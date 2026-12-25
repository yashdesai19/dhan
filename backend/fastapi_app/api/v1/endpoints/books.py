"""FastAPI endpoints for DHAN Books."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from fastapi_app.api.deps import require_current_user
from fastapi_app.db.session import get_db
from fastapi_app.models.user import User
from fastapi_app.schemas.book import BookCreate, BookResponse, BookUpdate
from fastapi_app.services import book_service

router = APIRouter(prefix="/books", tags=["Books"])


@router.get("", response_model=list[BookResponse])
async def list_books(
    current_user: Annotated[User, Depends(require_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    include_archived: bool = Query(default=False, description="Include closed books"),
) -> list[BookResponse]:
    """List the authenticated user's business books."""
    books = await book_service.list_books(
        db=db, user_id=current_user.id, include_archived=include_archived
    )
    return [BookResponse.model_validate(b) for b in books]


@router.post("", response_model=BookResponse, status_code=status.HTTP_201_CREATED)
async def create_book(
    payload: BookCreate,
    current_user: Annotated[User, Depends(require_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> BookResponse:
    """Create a business book with its cash account and categories."""
    book = await book_service.create_book(db=db, user_id=current_user.id, data=payload)
    return BookResponse.model_validate(book)


@router.patch("/{book_id}", response_model=BookResponse)
async def update_book(
    book_id: uuid.UUID,
    payload: BookUpdate,
    current_user: Annotated[User, Depends(require_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> BookResponse:
    """Rename, close or reopen a book."""
    book = await book_service.update_book(
        db=db, user_id=current_user.id, book_id=book_id, data=payload
    )
    return BookResponse.model_validate(book)
