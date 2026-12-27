"""Pydantic schemas for DHAN Clients and their bills."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from fastapi_app.core.money import MAX_MONEY


def _not_blank(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("This cannot be empty or blank")
    return cleaned


ClientName = Annotated[str, Field(min_length=1, max_length=100), AfterValidator(_not_blank)]
BillTitle = Annotated[str, Field(min_length=1, max_length=150), AfterValidator(_not_blank)]
BillAmount = Annotated[Decimal, Field(gt=0, le=MAX_MONEY, decimal_places=2)]

# Chosen by the app, which sends it again when the answer to the first try got lost: what it saves
# is then recorded once
ChosenId = Annotated[uuid.UUID | None, Field(default=None)]


class ClientCreate(BaseModel):
    """Schema for adding a client."""

    id: ChosenId
    name: ClientName
    # The business book the work is for; null means Personal
    book_id: uuid.UUID | None = None


class ClientUpdate(BaseModel):
    """Rename a client, move it to another book, put it away (archived: true) or bring it back;
    fields left out don't change."""

    name: ClientName | None = None
    book_id: uuid.UUID | None = None
    archived: bool | None = None


class BillCreate(BaseModel):
    """Schema for billing a client."""

    id: ChosenId
    title: BillTitle
    amount: BillAmount
    bill_date: date


class BillUpdate(BaseModel):
    """Schema for correcting a bill; fields left out don't change."""

    title: BillTitle | None = None
    amount: BillAmount | None = None
    bill_date: date | None = None


class BillResponse(BaseModel):
    """API response schema for a bill."""

    id: uuid.UUID
    title: str
    amount: Decimal
    bill_date: date

    model_config = ConfigDict(from_attributes=True)


class ClientResponse(BaseModel):
    """API response schema for a client with its bills, oldest first."""

    id: uuid.UUID
    name: str
    book_id: uuid.UUID | None = None
    archived: bool
    bills: list[BillResponse]
    received: Decimal = Field(..., description="Everything this client has paid, in every book")
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
