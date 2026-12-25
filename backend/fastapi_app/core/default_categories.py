"""Categories every user, and every business book, starts with.

They are only a starting point: once created they belong to the user, who can rename them, remove
them and add others.
"""

from typing import NamedTuple


class DefaultCategory(NamedTuple):
    name: str
    kind: str  # expense or income
    icon: str
    # What the app shows on chips and as the title of an entry saved without one
    short: str


PERSONAL_CATEGORIES = (
    DefaultCategory("Food", "expense", "food", "Food"),
    DefaultCategory("Transport", "expense", "car", "Transport"),
    DefaultCategory("Shopping", "expense", "bag", "Shopping"),
    DefaultCategory("Bills", "expense", "bolt", "Bills"),
    DefaultCategory("Health", "expense", "heart", "Health"),
    DefaultCategory("Fun and subscriptions", "expense", "film", "Fun"),
    DefaultCategory("Home", "expense", "home", "Home"),
    DefaultCategory("Gifts", "expense", "gift", "Gifts"),
    DefaultCategory("Salary", "income", "income", "Salary"),
    DefaultCategory("Freelancing", "income", "briefcase", "Freelancing"),
    DefaultCategory("Business", "income", "briefcase", "Business"),
    DefaultCategory("Gift", "income", "gift", "Gift"),
    DefaultCategory("Cashback", "income", "coin", "Cashback"),
    DefaultCategory("Interest", "income", "percent", "Interest"),
    DefaultCategory("Other", "income", "coin", "Other"),
)

BUSINESS_CATEGORIES = (
    DefaultCategory("Stock purchase", "expense", "bag", "Stock"),
    DefaultCategory("Shop rent", "expense", "home", "Rent"),
    DefaultCategory("Staff salary", "expense", "users", "Staff"),
    DefaultCategory("Utilities", "expense", "bolt", "Utilities"),
    DefaultCategory("Business travel", "expense", "car", "Travel"),
    DefaultCategory("Other business expense", "expense", "tag", "Other"),
    DefaultCategory("Sales", "income", "income", "Sales"),
    DefaultCategory("Services", "income", "briefcase", "Services"),
    DefaultCategory("Other business income", "income", "coin", "Other"),
)

# Custom categories keep 0, so they come before these on the entry screens
ORDER_STEP = 10

_SHORT = {(c.name.lower(), c.kind): c.short for c in (*PERSONAL_CATEGORIES, *BUSINESS_CATEGORIES)}
_BUSINESS = {(c.name.lower(), c.kind) for c in BUSINESS_CATEGORIES}


def short_label(name: str, kind: str) -> str:
    """The label the app shows for a category: its short form when it has one."""
    return _SHORT.get((name.strip().lower(), kind), name)


def is_business_default(name: str, kind: str) -> bool:
    return (name.strip().lower(), kind) in _BUSINESS
