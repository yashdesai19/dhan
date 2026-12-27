"""Business logic, financial calculations, and database transactions for DHAN Transactions."""

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from fastapi_app.core.periods import assume_local
from fastapi_app.models.account import Account
from fastapi_app.models.category import Category
from fastapi_app.models.client import Client
from fastapi_app.models.transaction import Transaction
from fastapi_app.schemas.transaction import TransactionCreate, TransactionUpdate
from fastapi_app.services.book_service import in_open_book


async def _get_account_for_update(
    db: AsyncSession,
    user_id: uuid.UUID,
    account_id: uuid.UUID,
) -> Account:
    """Fetch an account with a row-level lock (FOR UPDATE) ensuring user ownership."""
    query = (
        select(Account)
        .where(Account.id == account_id, Account.user_id == user_id)
        .with_for_update()
    )
    result = await db.execute(query)
    account = result.scalars().first()
    if account is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Account '{account_id}' not found or does not belong to user.",
        )
    return account


def _refuse_closed_book(account: Account) -> None:
    """An entry added to a closed book would vanish from the user's lists the moment it is saved."""
    if account.in_closed_book:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"'{account.name}' is in a closed book. Reopen the book to use it.",
        )


async def _lock_accounts(
    db: AsyncSession, user_id: uuid.UUID, *account_ids: uuid.UUID | None
) -> None:
    """Lock every account a change touches, always in the same order, so two changes at once wait
    for each other instead of deadlocking."""
    ids = {account_id for account_id in account_ids if account_id is not None}
    await db.execute(
        select(Account.id)
        .where(Account.id.in_(ids), Account.user_id == user_id)
        .order_by(Account.id)
        .with_for_update()
    )


async def _get_transaction_for_update(
    db: AsyncSession, user_id: uuid.UUID, transaction_id: uuid.UUID
) -> Transaction:
    """The user's transaction, locked and read again, so the second of two deletes or edits sent
    at once sees what the first one did and can't move the money twice."""
    query = (
        select(Transaction)
        .where(Transaction.id == transaction_id, Transaction.user_id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    tx = (await db.execute(query)).scalars().first()
    if tx is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaction not found.",
        )
    return tx


async def hold_id(db: AsyncSession, new_id: uuid.UUID) -> None:
    """Requests that save under the same id wait for each other, so the second of two copies of
    one request sees what the first saved instead of saving it again."""
    await db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(str(new_id), 0))))


def _refuse_split(tx: Transaction) -> None:
    """A group-expense payment changes with its group expense, never on its own. Once that expense
    is gone, what is left is an ordinary expense."""
    if tx.type != "split":
        return
    if tx.split_expense_id is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This payment belongs to a group expense. Change or delete it in Splits.",
        )
    tx.type = "expense"


async def _revert_balances(db: AsyncSession, user_id: uuid.UUID, tx: Transaction) -> None:
    """Take back what a transaction did to its accounts."""
    source = await _get_account_for_update(db, user_id, tx.account_id)
    if tx.type == "income":
        source.balance = Decimal(str(source.balance)) - tx.amount
    else:
        source.balance = Decimal(str(source.balance)) + tx.amount
    # A transfer has no destination left once that account was deleted
    if tx.type == "transfer" and tx.destination_account_id is not None:
        destination = await _get_account_for_update(db, user_id, tx.destination_account_id)
        destination.balance = Decimal(str(destination.balance)) - tx.amount


async def _validate_category(
    db: AsyncSession,
    user_id: uuid.UUID,
    category_id: uuid.UUID | None,
) -> None:
    """Verify that a category exists and is accessible to the user (owned or system default)."""
    if category_id is None:
        return
    query = select(Category).where(
        Category.id == category_id,
        or_(
            Category.user_id == user_id,
            Category.user_id.is_(None),
            Category.is_default.is_(True),
        ),
    )
    result = await db.execute(query)
    if result.scalars().first() is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Category '{category_id}' not found or is inaccessible.",
        )


async def _validate_client(
    db: AsyncSession, user_id: uuid.UUID, client_id: uuid.UUID | None
) -> None:
    """Verify that a client is one of the user's own."""
    if client_id is None:
        return
    query = select(Client.id).where(Client.id == client_id, Client.user_id == user_id)
    if (await db.execute(query)).first() is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client not found.")


async def create_transaction(
    db: AsyncSession,
    user_id: uuid.UUID,
    data: TransactionCreate,
) -> Transaction:
    """Atomically record a transaction and apply financial balance updates."""
    clean_type = data.type.lower().strip()
    if clean_type not in {"expense", "income", "transfer"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid transaction type '{data.type}'. Must be 'expense', 'income', or 'transfer'.",
        )

    if data.amount <= Decimal("0.00"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Transaction amount must be strictly positive.",
        )

    if data.id is not None:
        await hold_id(db, data.id)
        saved = await db.get(Transaction, data.id)
        if saved is not None:
            if saved.user_id != user_id:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT, detail="That id is already in use."
                )
            return saved

    # Validate category accessibility
    await _validate_category(db, user_id, data.category_id)
    # Only income comes from a client
    client_id = data.client_id if clean_type == "income" else None
    await _validate_client(db, user_id, client_id)

    # Financial operations under database transaction
    await _lock_accounts(db, user_id, data.account_id, data.destination_account_id)
    source_acc = await _get_account_for_update(db, user_id, data.account_id)
    _refuse_closed_book(source_acc)

    if clean_type == "expense":
        # Expense decreases account balance
        source_acc.balance = Decimal(str(source_acc.balance)) - data.amount
        dest_account_id = None

    elif clean_type == "income":
        # Income increases account balance
        source_acc.balance = Decimal(str(source_acc.balance)) + data.amount
        dest_account_id = None

    elif clean_type == "transfer":
        # Transfer decreases source and increases destination
        if not data.destination_account_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Transfers require a destination account.",
            )
        if data.destination_account_id == data.account_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source account and destination account cannot be the same.",
            )

        dest_acc = await _get_account_for_update(db, user_id, data.destination_account_id)
        _refuse_closed_book(dest_acc)
        source_acc.balance = Decimal(str(source_acc.balance)) - data.amount
        dest_acc.balance = Decimal(str(dest_acc.balance)) + data.amount
        dest_account_id = data.destination_account_id
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported transaction type '{clean_type}'",
        )

    tx = Transaction(
        id=data.id or uuid.uuid4(),
        user_id=user_id,
        account_id=data.account_id,
        destination_account_id=dest_account_id,
        category_id=data.category_id,
        client_id=client_id,
        amount=data.amount,
        type=clean_type,
        description=data.description,
        transaction_date=data.transaction_date,
        notes=data.notes,
        status="completed",
        is_recurring=False,
    )
    db.add(tx)
    await db.commit()
    await db.refresh(tx)
    return tx


async def get_transaction(
    db: AsyncSession,
    user_id: uuid.UUID,
    transaction_id: uuid.UUID,
) -> Transaction:
    """Retrieve a single transaction strictly enforcing user ownership."""
    query = select(Transaction).where(Transaction.id == transaction_id)
    result = await db.execute(query)
    tx = result.scalars().first()

    if tx is None or tx.user_id != user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaction not found.",
        )
    return tx


async def list_transactions(
    db: AsyncSession,
    user_id: uuid.UUID,
    account_id: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
    transaction_type: str | None = None,
    start_date: datetime | None = None,
    end_date: datetime | None = None,
    search: str | None = None,
    sort_by: str = "date",
    sort_order: str = "desc",
    limit: int = 100,
    offset: int = 0,
) -> tuple[list[Transaction], int]:
    """List transactions for the authenticated user with filtering, search, sorting, and pagination.

    Entries of a closed book are left out until it is reopened.
    """
    query = select(Transaction).where(Transaction.user_id == user_id, in_open_book(user_id))

    if account_id:
        query = query.where(
            or_(
                Transaction.account_id == account_id,
                Transaction.destination_account_id == account_id,
            )
        )

    if category_id:
        query = query.where(Transaction.category_id == category_id)

    if transaction_type:
        query = query.where(Transaction.type == transaction_type.lower().strip())

    if start_date:
        query = query.where(Transaction.transaction_date >= assume_local(start_date))

    if end_date:
        query = query.where(Transaction.transaction_date <= assume_local(end_date))

    if search:
        term = search.strip().lower()
        query = query.where(
            or_(
                # autoescape: a typed % or _ is looked for as it is, not as a wildcard
                func.lower(Transaction.description).contains(term, autoescape=True),
                func.lower(Transaction.notes).contains(term, autoescape=True),
            )
        )

    # Total count
    count_query = select(func.count()).select_from(query.subquery())
    total_count = (await db.execute(count_query)).scalar() or 0

    # Sorting
    sort_column: Any = Transaction.transaction_date
    if sort_by == "amount":
        sort_column = Transaction.amount
    elif sort_by == "created_at":
        sort_column = Transaction.created_at

    # Entries can share a date or amount: created_at and id settle the order, or a page could
    # repeat some entries and leave others out
    order = [sort_column, Transaction.created_at, Transaction.id]
    if sort_order.lower() == "asc":
        query = query.order_by(*(column.asc() for column in order))
    else:
        query = query.order_by(*(desc(column) for column in order))

    query = query.offset(offset).limit(limit)
    result = await db.execute(query)
    items = list(result.scalars().all())

    return items, total_count


async def delete_transaction(
    db: AsyncSession,
    user_id: uuid.UUID,
    transaction_id: uuid.UUID,
) -> None:
    """Delete a transaction and atomically revert its financial balance impact."""
    tx = await _get_transaction_for_update(db, user_id, transaction_id)
    _refuse_split(tx)
    await _lock_accounts(db, user_id, tx.account_id, tx.destination_account_id)
    await _revert_balances(db, user_id, tx)
    await db.delete(tx)
    await db.commit()


async def update_transaction(
    db: AsyncSession,
    user_id: uuid.UUID,
    transaction_id: uuid.UUID,
    data: TransactionUpdate,
) -> Transaction:
    """Update a transaction, atomically adjusting account balances if financial attributes change."""
    tx = await _get_transaction_for_update(db, user_id, transaction_id)
    _refuse_split(tx)

    # Check if financial attributes are being updated
    financial_update_requested = (
        data.amount is not None
        or data.type is not None
        or data.account_id is not None
        or data.destination_account_id is not None
    )

    if financial_update_requested:
        # Step 1: Revert old financial effect
        await _lock_accounts(
            db,
            user_id,
            tx.account_id,
            tx.destination_account_id,
            data.account_id,
            data.destination_account_id,
        )
        await _revert_balances(db, user_id, tx)

        # Step 2: Resolve target financial values
        target_type = data.type.lower().strip() if data.type else tx.type
        target_amount = data.amount if data.amount is not None else tx.amount
        target_source_id = data.account_id if data.account_id else tx.account_id
        target_dest_id = (
            data.destination_account_id
            if data.destination_account_id is not None
            else tx.destination_account_id
        )

        if target_amount <= Decimal("0.00"):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Transaction amount must be strictly positive.",
            )

        # Step 3: Apply new financial effect
        kept = {tx.account_id, tx.destination_account_id}
        moved_to = {target_source_id}
        if target_type == "transfer" and target_dest_id:
            moved_to.add(target_dest_id)
        for account_id in moved_to - kept:
            _refuse_closed_book(await _get_account_for_update(db, user_id, account_id))
        if target_type == "expense":
            new_source = await _get_account_for_update(db, user_id, target_source_id)
            new_source.balance = Decimal(str(new_source.balance)) - target_amount
            tx.destination_account_id = None
        elif target_type == "income":
            new_source = await _get_account_for_update(db, user_id, target_source_id)
            new_source.balance = Decimal(str(new_source.balance)) + target_amount
            tx.destination_account_id = None
        elif target_type == "transfer":
            # Only a transfer whose destination was deleted since may go on without one
            destination_deleted = tx.type == "transfer" and tx.destination_account_id is None
            if not target_dest_id and not destination_deleted:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Transfers require a destination account.",
                )
            if target_source_id == target_dest_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Source account and destination account cannot be the same.",
                )
            new_source = await _get_account_for_update(db, user_id, target_source_id)
            new_source.balance = Decimal(str(new_source.balance)) - target_amount
            if target_dest_id:
                new_dest = await _get_account_for_update(db, user_id, target_dest_id)
                new_dest.balance = Decimal(str(new_dest.balance)) + target_amount
            tx.destination_account_id = target_dest_id

        tx.type = target_type
        tx.amount = target_amount
        tx.account_id = target_source_id

    # Update non-financial attributes
    if "category_id" in data.model_fields_set:
        await _validate_category(db, user_id, data.category_id)
        tx.category_id = data.category_id

    if tx.type != "income":
        tx.client_id = None
    elif "client_id" in data.model_fields_set:
        await _validate_client(db, user_id, data.client_id)
        tx.client_id = data.client_id

    if data.description is not None:
        tx.description = data.description

    if data.transaction_date is not None:
        tx.transaction_date = data.transaction_date

    if data.notes is not None:
        tx.notes = data.notes

    await db.commit()
    await db.refresh(tx)
    return tx
