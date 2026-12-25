"""Business logic for DHAN Books."""

import uuid

from fastapi import HTTPException, status
from sqlalchemy import ColumnElement, Select, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from fastapi_app.core.default_categories import BUSINESS_CATEGORIES, ORDER_STEP
from fastapi_app.models.account import Account
from fastapi_app.models.book import Book
from fastapi_app.models.category import Category
from fastapi_app.models.transaction import Transaction
from fastapi_app.schemas.book import BookCreate, BookUpdate

# ---------------------------------------------------------------- closed books


def closed_account_ids(user_id: uuid.UUID) -> Select[uuid.UUID]:
    """Accounts in the user's closed books: kept, but out of every list and total."""
    return select(Account.id).where(Account.user_id == user_id, Account.in_closed_book)


def in_open_book(user_id: uuid.UUID) -> ColumnElement[bool]:
    """Condition on Transaction: it belongs to a book that isn't closed. A transfer counts while
    either end does, so money moved out of a book closed later still shows where it went."""
    closed = closed_account_ids(user_id)
    return or_(
        Transaction.account_id.not_in(closed),
        and_(
            Transaction.type == "transfer",
            Transaction.destination_account_id.is_not(None),
            Transaction.destination_account_id.not_in(closed),
        ),
    )


def account_name_taken(
    user_id: uuid.UUID, name: str, besides: uuid.UUID | None = None
) -> Select[uuid.UUID]:
    """An account the user can see that already has this name (those in closed books don't count)."""
    query = select(Account.id).where(
        Account.user_id == user_id,
        func.lower(Account.name) == name.strip().lower(),
        Account.archived.is_(False),
        Account.in_closed_book.is_(False),
    )
    return query if besides is None else query.where(Account.id != besides)


# ---------------------------------------------------------------- books


async def list_books(
    db: AsyncSession, user_id: uuid.UUID, include_archived: bool = False
) -> list[Book]:
    """The user's business books, oldest first; closed ones only when asked for."""
    query = select(Book).where(Book.user_id == user_id)
    if not include_archived:
        query = query.where(Book.archived.is_(False))
    return list((await db.execute(query.order_by(Book.created_at))).scalars().all())


async def _refuse_taken_name(
    db: AsyncSession, user_id: uuid.UUID, name: str, besides: uuid.UUID | None = None
) -> None:
    query = select(Book.id).where(
        Book.user_id == user_id,
        func.lower(Book.name) == name.lower(),
        Book.archived.is_(False),
    )
    if besides is not None:
        query = query.where(Book.id != besides)
    if (await db.execute(query)).first() is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A book named '{name}' already exists.",
        )


async def _free_account_name(db: AsyncSession, user_id: uuid.UUID, wanted: str) -> str:
    """The wanted account name, numbered if the user already has one called that."""
    name, n = wanted, 2
    while (await db.execute(account_name_taken(user_id, name))).first() is not None:
        name, n = f"{wanted} {n}", n + 1
    return name


async def create_book(db: AsyncSession, user_id: uuid.UUID, data: BookCreate) -> Book:
    """Create a business book with a cash account and its own categories, so entries can start
    at once."""
    await _refuse_taken_name(db, user_id, data.name)

    book = Book(id=uuid.uuid4(), user_id=user_id, name=data.name, kind="business")
    db.add(book)
    await db.flush()

    cash_name = await _free_account_name(db, user_id, f"{data.name} Cash")
    db.add(Account(user_id=user_id, name=cash_name, type="cash", book_id=book.id))
    db.add_all(
        Category(
            user_id=user_id,
            book_id=book.id,
            name=c.name,
            category_type=c.kind,
            icon=c.icon,
            ordering=i * ORDER_STEP,
        )
        for i, c in enumerate(BUSINESS_CATEGORIES, start=1)
    )

    await db.commit()
    await db.refresh(book)
    return book


async def update_book(
    db: AsyncSession, user_id: uuid.UUID, book_id: uuid.UUID, data: BookUpdate
) -> Book:
    """Rename, close or reopen a book. Nothing in it is ever deleted."""
    query = select(Book).where(Book.id == book_id, Book.user_id == user_id)
    book = (await db.execute(query)).scalar_one_or_none()
    if book is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Book not found.")

    name = data.name if data.name is not None else book.name
    archived = data.archived if data.archived is not None else book.archived
    reopening = book.archived and not archived
    if not archived and (reopening or name.lower() != book.name.lower()):
        await _refuse_taken_name(db, user_id, name, besides=book.id)

    if name != book.name:
        # The cash account made with the book is named after it, so it follows along
        cash = (
            (
                await db.execute(
                    select(Account).where(
                        Account.book_id == book.id, Account.name == f"{book.name} Cash"
                    )
                )
            )
            .scalars()
            .first()
        )
        if cash is not None:
            wanted = f"{name} Cash"
            taken = await db.execute(account_name_taken(user_id, wanted, besides=cash.id))
            if taken.first() is None:
                cash.name = wanted
        book.name = name
    book.archived = archived

    await db.commit()
    await db.refresh(book)
    return book


async def ensure_owned(db: AsyncSession, user_id: uuid.UUID, book_id: uuid.UUID) -> None:
    """Reject a book that is missing, closed or someone else's."""
    query = select(Book.id).where(
        Book.id == book_id, Book.user_id == user_id, Book.archived.is_(False)
    )
    if (await db.execute(query)).first() is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Book not found.")
