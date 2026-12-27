"""add_clients

Clients, what they were billed, and which client an income entry came from.

Additive only: two new tables and one nullable column, so existing rows and already-installed app
versions are unaffected. It also closes these tables, and dhan_books, to Supabase's own web API.

Revision ID: e2a3b4c5d6f7
Revises: d1f2a3b4c5e6
Create Date: 2026-12-27 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'e2a3b4c5d6f7'
down_revision: Union[str, None] = 'd1f2a3b4c5e6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'dhan_clients',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('user_id', sa.UUID(), nullable=False),
        sa.Column('book_id', sa.UUID(), nullable=True),
        sa.Column('name', sa.String(length=100), nullable=False),
        sa.Column('archived', sa.Boolean(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], name='fk_dhan_clients_user_id', ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['book_id'], ['dhan_books.id'], name='fk_dhan_clients_book_id', ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id', name='pk_dhan_clients'),
    )
    op.create_index('ix_dhan_clients_user_id', 'dhan_clients', ['user_id'])
    op.create_index('ix_dhan_clients_book_id', 'dhan_clients', ['book_id'])

    op.create_table(
        'dhan_client_bills',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('client_id', sa.UUID(), nullable=False),
        sa.Column('title', sa.String(length=150), nullable=False),
        sa.Column('amount', sa.Numeric(precision=15, scale=2), nullable=False),
        sa.Column('bill_date', sa.Date(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint('amount > 0', name='ck_dhan_client_bills_amount_positive'),
        sa.ForeignKeyConstraint(['client_id'], ['dhan_clients.id'], name='fk_dhan_client_bills_client_id', ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name='pk_dhan_client_bills'),
    )
    op.create_index('ix_dhan_client_bills_client_id', 'dhan_client_bills', ['client_id'])

    op.add_column('dhan_transactions', sa.Column('client_id', sa.UUID(), nullable=True))
    op.create_index('ix_dhan_transactions_client_id', 'dhan_transactions', ['client_id'])
    op.create_foreign_key(
        'fk_dhan_transactions_client_id', 'dhan_transactions', 'dhan_clients', ['client_id'], ['id'], ondelete='SET NULL'
    )

    # Supabase serves every table over a web API of its own, to anyone with the project's public
    # key, unless row level security is on; with no policies it then shows nothing. The server owns
    # the tables, so nothing changes for it. The older tables have it, all but dhan_books.
    for table in ('dhan_books', 'dhan_clients', 'dhan_client_bills'):
        op.execute(f'ALTER TABLE {table} ENABLE ROW LEVEL SECURITY')


def downgrade() -> None:
    # Row level security stays on for dhan_books: without it the table would be open again
    op.drop_constraint('fk_dhan_transactions_client_id', 'dhan_transactions', type_='foreignkey')
    op.drop_index('ix_dhan_transactions_client_id', table_name='dhan_transactions')
    op.drop_column('dhan_transactions', 'client_id')
    op.drop_index('ix_dhan_client_bills_client_id', table_name='dhan_client_bills')
    op.drop_table('dhan_client_bills')
    op.drop_index('ix_dhan_clients_book_id', table_name='dhan_clients')
    op.drop_index('ix_dhan_clients_user_id', table_name='dhan_clients')
    op.drop_table('dhan_clients')
