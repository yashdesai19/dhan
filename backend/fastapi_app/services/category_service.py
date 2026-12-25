"""Business logic and database service for DHAN Categories."""

import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from fastapi_app.core.default_categories import is_business_default, short_label
from fastapi_app.models.category import Category
from fastapi_app.models.transaction import Transaction
from fastapi_app.schemas.category import CategoryCreate, CategoryUpdate
from fastapi_app.services import book_service


async def _same_name(
    db: AsyncSession,
    user_id: uuid.UUID,
    name: str,
    category_type: str,
    book_id: uuid.UUID | None,
    besides: uuid.UUID | None = None,
) -> Category | None:
    """The category already using this name in this book, one still in use before a removed one.

    Every book has its own list, so "Rent" can exist in each. Shared platform categories show in
    Personal, so they count there.
    """
    query = select(Category).where(
        func.lower(Category.name) == name.lower(), Category.category_type == category_type
    )
    if book_id is None:
        query = query.where(
            or_(
                Category.user_id == user_id,
                Category.user_id.is_(None),
                Category.is_default.is_(True),
            ),
            Category.book_id.is_(None),
        )
    else:
        query = query.where(Category.user_id == user_id, Category.book_id == book_id)
    if besides is not None:
        query = query.where(Category.id != besides)
    return (await db.execute(query.order_by(Category.is_active.desc()))).scalars().first()


def _name_taken(name: str, category_type: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=f"A category named '{name}' for type '{category_type}' already exists.",
    )


async def list_categories(
    db: AsyncSession,
    user_id: uuid.UUID,
    category_type: str | None = None,
    is_active: bool | None = None,
) -> list[Category]:
    """List system default categories plus user's custom categories.

    Strictly excludes categories created by other users.
    """
    # Allowed: (user_id == current_user) OR (user_id is NULL) OR (is_default is TRUE)
    query = select(Category).where(
        or_(
            Category.user_id == user_id,
            Category.user_id.is_(None),
            Category.is_default.is_(True),
        )
    )

    if category_type:
        query = query.where(Category.category_type == category_type.lower().strip())

    if is_active is not None:
        query = query.where(Category.is_active.is_(is_active))

    query = query.order_by(Category.ordering.asc(), Category.name.asc())
    result = await db.execute(query)
    return list(result.scalars().all())


async def create_category(
    db: AsyncSession,
    user_id: uuid.UUID,
    data: CategoryCreate,
) -> Category:
    """Create a custom category in one of the user's books, with a name unique in that book.

    Adding a name that was removed earlier brings the old category back, entries and all.
    """
    clean_name = data.name.strip()
    clean_type = data.category_type.lower().strip()

    if data.book_id is not None:
        await book_service.ensure_owned(db, user_id, data.book_id)
    elif "book_id" not in data.model_fields_set and is_business_default(clean_name, clean_type):
        # App versions from before each book had its own categories add these themselves when
        # making a book. create_book does it now, and here they would land in Personal.
        raise _name_taken(clean_name, clean_type)
    if data.parent_id is not None:
        await get_category(db, user_id, data.parent_id)  # 404 unless they can see it

    existing = await _same_name(db, user_id, clean_name, clean_type, data.book_id)
    if existing is not None:
        if existing.is_active or existing.user_id != user_id or not data.is_active:
            raise _name_taken(clean_name, clean_type)
        existing.is_active = True
        existing.name = clean_name
        existing.icon = data.icon or existing.icon
        await db.commit()
        await db.refresh(existing)
        return existing

    category = Category(
        user_id=user_id,
        book_id=data.book_id,
        name=clean_name,
        category_type=clean_type,
        icon=data.icon,
        color=data.color,
        is_default=False,
        is_active=data.is_active,
        ordering=data.ordering,
        parent_id=data.parent_id,
    )
    db.add(category)
    await db.commit()
    await db.refresh(category)
    return category


async def get_category(
    db: AsyncSession,
    user_id: uuid.UUID,
    category_id: uuid.UUID,
) -> Category:
    """Retrieve a category ensuring user owns it or it is a system default."""
    query = select(Category).where(Category.id == category_id)
    result = await db.execute(query)
    category = result.scalars().first()

    if category is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Category not found.",
        )

    # If it is owned by someone else and not a system category, deny access
    if category.user_id is not None and category.user_id != user_id and not category.is_default:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Category not found.",
        )

    return category


async def update_category(
    db: AsyncSession,
    user_id: uuid.UUID,
    category_id: uuid.UUID,
    data: CategoryUpdate,
) -> Category:
    """Update a custom category owned by the authenticated user.

    System categories cannot be modified by regular users.
    """
    query = select(Category).where(Category.id == category_id)
    result = await db.execute(query)
    category = result.scalars().first()

    if category is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Category not found.",
        )

    # Protect system categories from mutation
    if category.is_default or category.user_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Default platform categories cannot be modified.",
        )

    # Strictly enforce ownership: User A cannot modify User B's category
    if category.user_id != user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Category not found.",
        )

    target_type = (
        data.category_type.lower().strip() if data.category_type else category.category_type
    )
    target_name = data.name.strip() if data.name else category.name

    restoring = data.is_active is True and not category.is_active
    if (
        restoring
        or target_name.lower() != category.name.lower()
        or target_type != category.category_type
    ):
        existing = await _same_name(
            db, user_id, target_name, target_type, category.book_id, besides=category_id
        )
        # A removed one doesn't stand in the way: only what the user can see counts
        if existing is not None and existing.is_active:
            raise _name_taken(target_name, target_type)

    if target_name != category.name:
        # An entry saved without a title is called after its category, so it follows the new name
        await db.execute(
            update(Transaction)
            .where(
                Transaction.user_id == user_id,
                Transaction.category_id == category_id,
                Transaction.description.in_(
                    {category.name, short_label(category.name, category.category_type)}
                ),
            )
            .values(description=short_label(target_name, target_type))
        )
        category.name = target_name
    if data.category_type is not None:
        category.category_type = data.category_type.lower().strip()
    if data.icon is not None:
        category.icon = data.icon
    if data.color is not None:
        category.color = data.color
    if data.is_active is not None:
        category.is_active = data.is_active
    if data.ordering is not None:
        category.ordering = data.ordering

    await db.commit()
    await db.refresh(category)
    return category
