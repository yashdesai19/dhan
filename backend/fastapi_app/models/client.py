"""SQLAlchemy models for DHAN Clients: who the user works for, and what they were billed."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Numeric,
    String,
    func,
    select,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

from fastapi_app.db.base import Base
from fastapi_app.models.transaction import Transaction


class Client(Base):
    """Someone the user bills for work.

    What they pay is an ordinary income Transaction with their id on it, so the money is in an
    account and in the reports once. They still owe their bills less those payments.
    """

    __tablename__ = "dhan_clients"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", name="fk_dhan_clients_user_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The book the work is for; empty means the user's Personal book
    book_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("dhan_books.id", name="fk_dhan_clients_book_id", ondelete="SET NULL"),
        nullable=True,
        default=None,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    # Put away by the user: out of lists and totals, but kept with its bills and payments
    archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
        nullable=False,
    )

    # Worked out on load. It counts payments into every book, closed ones too: whichever account
    # the money went to, the client did pay it
    received: Mapped[Decimal] = column_property(
        select(func.coalesce(func.sum(Transaction.amount), 0))
        .where(
            Transaction.client_id == id,
            Transaction.type == "income",
            Transaction.status == "completed",
        )
        .correlate_except(Transaction)
        .scalar_subquery()
    )

    bills: Mapped[list["ClientBill"]] = relationship(
        "ClientBill",
        back_populates="client",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ClientBill.bill_date, ClientBill.created_at",
        lazy="selectin",
    )


class ClientBill(Base):
    """An amount a client was billed. It is not income: that comes with the payment."""

    __tablename__ = "dhan_client_bills"
    __table_args__ = (CheckConstraint("amount > 0", name="ck_dhan_client_bills_amount_positive"),)

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    client_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("dhan_clients.id", name="fk_dhan_client_bills_client_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(15, 2), nullable=False)
    bill_date: Mapped[date] = mapped_column(Date, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
        nullable=False,
    )

    client: Mapped[Client] = relationship("Client", back_populates="bills")
