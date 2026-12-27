"""Business logic for DHAN Clients: what each was billed. Their payments are transactions."""

import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from fastapi_app.models.client import Client, ClientBill
from fastapi_app.models.transaction import Transaction
from fastapi_app.schemas.client import BillCreate, BillUpdate, ClientCreate, ClientUpdate
from fastapi_app.services import book_service
from fastapi_app.services.transaction_service import hold_id

_ID_IN_USE = HTTPException(
    status_code=status.HTTP_409_CONFLICT, detail="That id is already in use."
)


# ---------------------------------------------------------------- clients


async def list_clients(db: AsyncSession, user_id: uuid.UUID) -> list[Client]:
    """Every client of the user, put-away ones too: older payments still show their names."""
    query = select(Client).where(Client.user_id == user_id).order_by(Client.created_at)
    return list((await db.execute(query)).scalars().all())


async def _get_client(db: AsyncSession, user_id: uuid.UUID, client_id: uuid.UUID) -> Client:
    """The user's client as it is now, with its bills and what it has paid."""
    query = (
        select(Client)
        .where(Client.id == client_id, Client.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    client = (await db.execute(query)).scalars().first()
    if client is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")
    return client


async def _refuse_taken_name(
    db: AsyncSession,
    user_id: uuid.UUID,
    name: str,
    book_id: uuid.UUID | None,
    besides: uuid.UUID | None = None,
) -> None:
    """Two clients of one book with the same name couldn't be told apart. One that was put away
    doesn't stand in the way."""
    query = select(Client.id).where(
        Client.user_id == user_id,
        func.lower(Client.name) == name.lower(),
        Client.book_id.is_(None) if book_id is None else Client.book_id == book_id,
        Client.archived.is_(False),
    )
    if besides is not None:
        query = query.where(Client.id != besides)
    if (await db.execute(query)).first() is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You already have a client named '{name}'.",
        )


async def create_client(db: AsyncSession, user_id: uuid.UUID, data: ClientCreate) -> Client:
    """Add a client to one of the user's books."""
    if data.id is not None:
        await hold_id(db, data.id)
        saved = await db.get(Client, data.id)
        if saved is not None:
            if saved.user_id != user_id:
                raise _ID_IN_USE
            return saved
    if data.book_id is not None:
        await book_service.ensure_owned(db, user_id, data.book_id)
    await _refuse_taken_name(db, user_id, data.name, data.book_id)

    client = Client(
        id=data.id or uuid.uuid4(), user_id=user_id, book_id=data.book_id, name=data.name
    )
    db.add(client)
    await db.commit()
    return await _get_client(db, user_id, client.id)


async def update_client(
    db: AsyncSession, user_id: uuid.UUID, client_id: uuid.UUID, data: ClientUpdate
) -> Client:
    """Rename or move a client, put it away or bring it back. Nothing in it is ever deleted."""
    client = await _get_client(db, user_id, client_id)
    name = data.name if data.name is not None else client.name
    book_id = data.book_id if "book_id" in data.model_fields_set else client.book_id
    archived = data.archived if data.archived is not None else client.archived

    moving = book_id != client.book_id
    if moving and book_id is not None:
        await book_service.ensure_owned(db, user_id, book_id)
    restoring = client.archived and not archived
    if not archived and (restoring or moving or name.lower() != client.name.lower()):
        await _refuse_taken_name(db, user_id, name, book_id, besides=client.id)

    if name != client.name:
        # A payment is called after its client unless the user wrote something else, so it follows
        await db.execute(
            update(Transaction)
            .where(
                Transaction.user_id == user_id,
                Transaction.client_id == client.id,
                Transaction.description == client.name,
            )
            .values(description=name)
        )
        client.name = name
    client.book_id = book_id
    client.archived = archived

    await db.commit()
    return await _get_client(db, user_id, client_id)


# ---------------------------------------------------------------- bills


async def _get_bill(
    db: AsyncSession, user_id: uuid.UUID, client_id: uuid.UUID, bill_id: uuid.UUID
) -> ClientBill:
    query = (
        select(ClientBill)
        .join(Client)
        .where(ClientBill.id == bill_id, Client.id == client_id, Client.user_id == user_id)
    )
    bill = (await db.execute(query)).scalars().first()
    if bill is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bill not found.")
    return bill


async def add_bill(
    db: AsyncSession, user_id: uuid.UUID, client_id: uuid.UUID, data: BillCreate
) -> ClientBill:
    """Bill a client. It moves no money and is no income: that comes with the payment."""
    await _get_client(db, user_id, client_id)
    if data.id is not None:
        await hold_id(db, data.id)
        saved = await db.get(ClientBill, data.id)
        if saved is not None:
            if saved.client_id != client_id:
                raise _ID_IN_USE
            return saved

    bill = ClientBill(
        id=data.id or uuid.uuid4(),
        client_id=client_id,
        title=data.title,
        amount=data.amount,
        bill_date=data.bill_date,
    )
    db.add(bill)
    await db.commit()
    await db.refresh(bill)
    return bill


async def update_bill(
    db: AsyncSession,
    user_id: uuid.UUID,
    client_id: uuid.UUID,
    bill_id: uuid.UUID,
    data: BillUpdate,
) -> ClientBill:
    """Correct a bill."""
    bill = await _get_bill(db, user_id, client_id, bill_id)
    if data.title is not None:
        bill.title = data.title
    if data.amount is not None:
        bill.amount = data.amount
    if data.bill_date is not None:
        bill.bill_date = data.bill_date
    await db.commit()
    await db.refresh(bill)
    return bill


async def delete_bill(
    db: AsyncSession, user_id: uuid.UUID, client_id: uuid.UUID, bill_id: uuid.UUID
) -> None:
    """Take back a bill. What the client has paid stays as it is."""
    await db.delete(await _get_bill(db, user_id, client_id, bill_id))
    await db.commit()
