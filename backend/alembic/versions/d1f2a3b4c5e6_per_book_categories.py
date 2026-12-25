"""per_book_categories

Each business book gets its own categories. Until now one set was shared by all of a user's books
and told apart from the personal ones only by name, so nothing could be renamed or removed.

The schema change is one nullable column, so already-installed app versions keep working. The rest
sorts the existing rows into books; no category, entry or amount is deleted.

Revision ID: d1f2a3b4c5e6
Revises: c9e0f1a2b3d4
Create Date: 2026-12-24 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'd1f2a3b4c5e6'
down_revision: Union[str, None] = 'c9e0f1a2b3d4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# As the app created them up to now (name, kind, icon, order); kept here so that later edits to the
# starting set don't change what this migration did
PERSONAL = """(VALUES
    ('Food', 'expense', 'food', 10), ('Transport', 'expense', 'car', 20),
    ('Shopping', 'expense', 'bag', 30), ('Bills', 'expense', 'bolt', 40),
    ('Health', 'expense', 'heart', 50), ('Fun and subscriptions', 'expense', 'film', 60),
    ('Home', 'expense', 'home', 70), ('Gifts', 'expense', 'gift', 80),
    ('Salary', 'income', 'income', 90), ('Freelancing', 'income', 'briefcase', 100),
    ('Business', 'income', 'briefcase', 110), ('Gift', 'income', 'gift', 120),
    ('Cashback', 'income', 'coin', 130), ('Interest', 'income', 'percent', 140),
    ('Other', 'income', 'coin', 150)
) AS d (name, kind, icon, ordering)"""

BUSINESS = """(VALUES
    ('Stock purchase', 'expense', 'bag', 10), ('Shop rent', 'expense', 'home', 20),
    ('Staff salary', 'expense', 'users', 30), ('Utilities', 'expense', 'bolt', 40),
    ('Business travel', 'expense', 'car', 50), ('Other business expense', 'expense', 'tag', 60),
    ('Sales', 'income', 'income', 70), ('Services', 'income', 'briefcase', 80),
    ('Other business income', 'income', 'coin', 90)
) AS d (name, kind, icon, ordering)"""

SAME = "lower(c.name) = lower(d.name) AND c.category_type = d.kind"


def upgrade() -> None:
    op.add_column('dhan_categories', sa.Column('book_id', sa.UUID(), nullable=True))
    op.create_index('ix_dhan_categories_book_id', 'dhan_categories', ['book_id'])
    op.create_foreign_key(
        'fk_dhan_categories_book_id', 'dhan_categories', 'dhan_books', ['book_id'], ['id'], ondelete='SET NULL'
    )

    # The order they are offered in, which the app used to keep to itself
    for defaults in (PERSONAL, BUSINESS):
        op.execute(f"""
            UPDATE dhan_categories c SET ordering = d.ordering FROM {defaults}
            WHERE c.user_id IS NOT NULL AND c.ordering = 0 AND {SAME}
        """)

    # The one shared business set goes to the user's first book...
    op.execute(f"""
        WITH first_book AS (
            SELECT DISTINCT ON (user_id) user_id, id FROM dhan_books ORDER BY user_id, created_at, id
        )
        UPDATE dhan_categories c SET book_id = f.id FROM first_book f, {BUSINESS}
        WHERE c.user_id = f.user_id AND {SAME}
    """)

    # Two phones starting at the same moment could each create the same category: keep the older one
    op.execute("""
        CREATE TEMP TABLE _twins ON COMMIT DROP AS
        SELECT * FROM (
            SELECT id, first_value(id) OVER (
                PARTITION BY user_id, book_id, lower(name), category_type
                ORDER BY is_active DESC, created_at, id
            ) AS keep
            FROM dhan_categories WHERE user_id IS NOT NULL
        ) x WHERE id <> keep
    """)
    for table in ('dhan_transactions', 'dhan_recurring_payments'):
        op.execute(f"UPDATE {table} x SET category_id = t.keep FROM _twins t WHERE x.category_id = t.id")
    op.execute("""
        UPDATE dhan_budgets b SET category_id = t.keep FROM _twins t
        WHERE b.category_id = t.id AND NOT EXISTS (
            SELECT 1 FROM dhan_budgets o
            WHERE o.user_id = b.user_id AND o.category_id = t.keep AND o.start_date = b.start_date
        )
    """)
    op.execute("UPDATE dhan_categories SET is_active = false WHERE id IN (SELECT id FROM _twins)")

    # ...and every other book gets a set of its own, which its entries move over to
    op.execute(f"""
        INSERT INTO dhan_categories (id, user_id, book_id, name, category_type, icon, color,
                                     is_default, is_active, ordering, created_at, updated_at)
        SELECT gen_random_uuid(), b.user_id, b.id, d.name, d.kind, d.icon, '',
               false, true, d.ordering, now(), now()
        FROM dhan_books b CROSS JOIN {BUSINESS}
        WHERE NOT EXISTS (SELECT 1 FROM dhan_categories c WHERE c.book_id = b.id AND {SAME})
    """)
    for table in ('dhan_transactions', 'dhan_recurring_payments'):
        op.execute(f"""
            UPDATE {table} x SET category_id = own.id
            FROM dhan_accounts a, dhan_categories shared, dhan_categories own
            WHERE x.account_id = a.id AND x.category_id = shared.id
              AND shared.book_id <> a.book_id AND own.book_id = a.book_id AND own.is_active
              AND lower(own.name) = lower(shared.name) AND own.category_type = shared.category_type
        """)

    # Left behind when creating a first book failed half way: no book, so nothing to offer them for
    op.execute(f"""
        UPDATE dhan_categories c SET is_active = false FROM {BUSINESS}
        WHERE c.user_id IS NOT NULL AND c.book_id IS NULL AND {SAME}
    """)

    # The app no longer adds missing personal categories on each launch (it would bring back
    # renamed ones), so complete every user's set once
    op.execute(f"""
        INSERT INTO dhan_categories (id, user_id, book_id, name, category_type, icon, color,
                                     is_default, is_active, ordering, created_at, updated_at)
        SELECT gen_random_uuid(), u.id, NULL, d.name, d.kind, d.icon, '',
               false, true, d.ordering, now(), now()
        FROM users u CROSS JOIN {PERSONAL}
        WHERE u.email NOT LIKE 'deleted-%@deleted.dhan' AND NOT EXISTS (
            SELECT 1 FROM dhan_categories c WHERE c.user_id = u.id AND c.book_id IS NULL AND {SAME}
        )
    """)


def downgrade() -> None:
    op.drop_constraint('fk_dhan_categories_book_id', 'dhan_categories', type_='foreignkey')
    op.drop_index('ix_dhan_categories_book_id', table_name='dhan_categories')
    op.drop_column('dhan_categories', 'book_id')
