"""Health check endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from fastapi_app.db.session import get_db
from fastapi_app.schemas.health import HealthResponse

router = APIRouter()


@router.get("/health", response_model=HealthResponse, tags=["Health"])
async def get_health() -> HealthResponse:
    """Return application health status."""
    return HealthResponse(status="ok")


@router.get("/health/db", response_model=HealthResponse, tags=["Health"])
async def get_database_health(db: Annotated[AsyncSession, Depends(get_db)]) -> HealthResponse:
    """Run a query against the database.

    A scheduled ping keeps the free Supabase project from pausing after a quiet week, which
    takes login and sign-up down with it.
    """
    try:
        await db.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Database unavailable."
        ) from exc
    return HealthResponse(status="ok")
