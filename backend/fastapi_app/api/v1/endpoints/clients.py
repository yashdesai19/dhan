"""FastAPI endpoints for DHAN Clients and their bills."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from fastapi_app.api.deps import require_current_user
from fastapi_app.db.session import get_db
from fastapi_app.models.user import User
from fastapi_app.schemas.client import (
    BillCreate,
    BillResponse,
    BillUpdate,
    ClientCreate,
    ClientResponse,
    ClientUpdate,
)
from fastapi_app.services import client_service

router = APIRouter(prefix="/clients", tags=["Clients"])

CurrentUser = Annotated[User, Depends(require_current_user)]
Db = Annotated[AsyncSession, Depends(get_db)]


@router.get("", response_model=list[ClientResponse])
async def list_clients(current_user: CurrentUser, db: Db) -> list[ClientResponse]:
    """List the user's clients with their bills and what each has paid."""
    clients = await client_service.list_clients(db=db, user_id=current_user.id)
    return [ClientResponse.model_validate(c) for c in clients]


@router.post("", response_model=ClientResponse, status_code=status.HTTP_201_CREATED)
async def create_client(payload: ClientCreate, current_user: CurrentUser, db: Db) -> ClientResponse:
    """Add a client."""
    client = await client_service.create_client(db=db, user_id=current_user.id, data=payload)
    return ClientResponse.model_validate(client)


@router.patch("/{client_id}", response_model=ClientResponse)
async def update_client(
    client_id: uuid.UUID, payload: ClientUpdate, current_user: CurrentUser, db: Db
) -> ClientResponse:
    """Rename or move a client, put it away or bring it back."""
    client = await client_service.update_client(
        db=db, user_id=current_user.id, client_id=client_id, data=payload
    )
    return ClientResponse.model_validate(client)


@router.post("/{client_id}/bills", response_model=BillResponse, status_code=status.HTTP_201_CREATED)
async def add_bill(
    client_id: uuid.UUID, payload: BillCreate, current_user: CurrentUser, db: Db
) -> BillResponse:
    """Bill a client for work."""
    bill = await client_service.add_bill(
        db=db, user_id=current_user.id, client_id=client_id, data=payload
    )
    return BillResponse.model_validate(bill)


@router.patch("/{client_id}/bills/{bill_id}", response_model=BillResponse)
async def update_bill(
    client_id: uuid.UUID,
    bill_id: uuid.UUID,
    payload: BillUpdate,
    current_user: CurrentUser,
    db: Db,
) -> BillResponse:
    """Correct a bill."""
    bill = await client_service.update_bill(
        db=db, user_id=current_user.id, client_id=client_id, bill_id=bill_id, data=payload
    )
    return BillResponse.model_validate(bill)


@router.delete("/{client_id}/bills/{bill_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_bill(
    client_id: uuid.UUID, bill_id: uuid.UUID, current_user: CurrentUser, db: Db
) -> None:
    """Take back a bill."""
    await client_service.delete_bill(
        db=db, user_id=current_user.id, client_id=client_id, bill_id=bill_id
    )
