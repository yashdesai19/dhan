"""Regressions found by the full audit of December 2026.

Money: a double tap, a deleted account or a deleted group must never move a balance twice, lose it
or leave an entry nobody can remove. Dates: "today" is India's, and the 31st stays the 31st.
Input: what can't be stored is the caller's mistake (4xx), never a server error.
"""

import asyncio
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import httpx
import pytest

from fastapi_app.core import periods
from fastapi_app.core.config import settings
from fastapi_app.core.rate_limit import RateLimiter
from fastapi_app.main import STATIC_DIR
from fastapi_app.services import auth as auth_service

PW = "SecurePassword123!"


async def register(client: httpx.AsyncClient, name: str) -> tuple[dict, dict, str]:
    email = f"{name.lower().replace(' ', '_')}_{uuid.uuid4().hex[:8]}@dhan.com"
    resp = await client.post("/auth/register", json={"name": name, "email": email, "password": PW})
    assert resp.status_code == 201, resp.text
    return resp.json()["user"], {"Authorization": f"Bearer {resp.json()['access_token']}"}, email


async def post(client: httpx.AsyncClient, headers: dict, url: str, body: dict) -> dict:
    resp = await client.post(url, headers=headers, json=body)
    assert resp.status_code in (200, 201), (url, resp.text)
    return resp.json()


async def get(client: httpx.AsyncClient, headers: dict, url: str) -> Any:
    resp = await client.get(url, headers=headers)
    assert resp.status_code == 200, (url, resp.text)
    return resp.json()


async def new_account(
    client: httpx.AsyncClient, headers: dict, name: str, balance: str = "10000", **extra: Any
) -> str:
    body = {"name": name, "balance": balance, "type": "bank", **extra}
    return (await post(client, headers, "/accounts", body))["id"]


async def balance_of(client: httpx.AsyncClient, headers: dict, account_id: str) -> Decimal:
    return Decimal((await get(client, headers, f"/accounts/{account_id}"))["balance"])


# ==============================================================================
# 1. TRANSACTIONS
# ==============================================================================


@pytest.mark.asyncio
async def test_01_deleting_twice_at_once_gives_the_money_back_once(
    async_client: httpx.AsyncClient,
) -> None:
    _, headers, _ = await register(async_client, "Double Delete")
    acc = await new_account(async_client, headers, "HDFC")
    for _ in range(3):
        tx = await post(
            async_client,
            headers,
            "/transactions",
            {"account_id": acc, "amount": "500", "type": "expense"},
        )
        taps = await asyncio.gather(
            *(async_client.delete(f"/transactions/{tx['id']}", headers=headers) for _ in range(4))
        )
        assert sorted(r.status_code for r in taps) == [204, 404, 404, 404]
        assert await balance_of(async_client, headers, acc) == Decimal("10000")


@pytest.mark.asyncio
async def test_02_editing_twice_at_once_keeps_the_balance_right(
    async_client: httpx.AsyncClient,
) -> None:
    _, headers, _ = await register(async_client, "Double Edit")
    acc = await new_account(async_client, headers, "HDFC")
    tx = await post(
        async_client,
        headers,
        "/transactions",
        {"account_id": acc, "amount": "500", "type": "expense"},
    )
    edits = await asyncio.gather(
        *(
            async_client.patch(
                f"/transactions/{tx['id']}", headers=headers, json={"amount": str(amount)}
            )
            for amount in (600, 700, 800, 900)
        )
    )
    assert [r.status_code for r in edits] == [200] * 4
    left = Decimal((await get(async_client, headers, f"/transactions/{tx['id']}"))["amount"])
    assert await balance_of(async_client, headers, acc) == Decimal("10000") - left


@pytest.mark.asyncio
async def test_03_opposite_transfers_at_once_dont_deadlock(async_client: httpx.AsyncClient) -> None:
    _, headers, _ = await register(async_client, "Both Ways")
    a = await new_account(async_client, headers, "A")
    b = await new_account(async_client, headers, "B")
    moves = [(a, b, "300"), (b, a, "100")] * 4
    done = await asyncio.gather(
        *(
            async_client.post(
                "/transactions",
                headers=headers,
                json={
                    "account_id": source,
                    "destination_account_id": dest,
                    "amount": amount,
                    "type": "transfer",
                },
            )
            for source, dest, amount in moves
        )
    )
    assert [r.status_code for r in done] == [201] * 8
    assert await balance_of(async_client, headers, a) == Decimal("9200")
    assert await balance_of(async_client, headers, b) == Decimal("10800")


@pytest.mark.asyncio
async def test_04_a_transfer_outlives_the_account_it_went_to(
    async_client: httpx.AsyncClient,
) -> None:
    _, headers, _ = await register(async_client, "Lost Destination")
    a = await new_account(async_client, headers, "A")
    b = await new_account(async_client, headers, "B")
    tx = await post(
        async_client,
        headers,
        "/transactions",
        {"account_id": a, "destination_account_id": b, "amount": "1000", "type": "transfer"},
    )
    assert (await async_client.delete(f"/accounts/{b}?hard=true", headers=headers)).is_success

    edited = await async_client.patch(
        f"/transactions/{tx['id']}", headers=headers, json={"amount": "1500"}
    )
    assert edited.status_code == 200, edited.text
    assert await balance_of(async_client, headers, a) == Decimal("8500")

    deleted = await async_client.delete(f"/transactions/{tx['id']}", headers=headers)
    assert deleted.status_code == 204, deleted.text
    assert await balance_of(async_client, headers, a) == Decimal("10000")


@pytest.mark.asyncio
async def test_05_pages_never_repeat_or_skip_entries_of_the_same_moment(
    async_client: httpx.AsyncClient,
) -> None:
    _, headers, _ = await register(async_client, "Pages")
    acc = await new_account(async_client, headers, "HDFC")
    made = {
        (
            await post(
                async_client,
                headers,
                "/transactions",
                {
                    "account_id": acc,
                    "amount": "10",
                    "type": "expense",
                    "transaction_date": "2026-09-10T12:00:00+05:30",
                },
            )
        )["id"]
        for _ in range(9)
    }
    whole = [t["id"] for t in await get(async_client, headers, "/transactions?limit=100")]
    paged: list[str] = []
    for offset in range(0, 10, 2):
        page = await get(async_client, headers, f"/transactions?limit=2&offset={offset}")
        paged += [t["id"] for t in page]
    assert paged == whole
    assert set(paged) == made and len(paged) == 9


@pytest.mark.asyncio
async def test_06_search_takes_percent_and_underscore_as_they_are(
    async_client: httpx.AsyncClient,
) -> None:
    _, headers, _ = await register(async_client, "Search")
    acc = await new_account(async_client, headers, "HDFC")
    for title in ("100% cotton shirt", "Auto 100", "gst_paid", "gst paid"):
        await post(
            async_client,
            headers,
            "/transactions",
            {"account_id": acc, "amount": "10", "type": "expense", "description": title},
        )

    async def found(q: str) -> list[str]:
        resp = await async_client.get("/transactions", headers=headers, params={"search": q})
        return sorted(t["description"] for t in resp.json())

    assert await found("100%") == ["100% cotton shirt"]
    assert await found("gst_") == ["gst_paid"]
    assert await found("AUTO") == ["Auto 100"]


# ==============================================================================
# 2. SPLITS
# ==============================================================================


async def paid_group_expense(client: httpx.AsyncClient, prefix: str) -> dict[str, Any]:
    """A group of two where the friend paid ₹1,200 for a villa from their own account."""
    owner, owner_h, _ = await register(client, f"{prefix} Owner")
    friend, friend_h, _ = await register(client, f"{prefix} Friend")
    acc = await new_account(client, friend_h, "Friend HDFC")
    group = await post(client, owner_h, "/groups", {"name": "Goa", "member_ids": [friend["id"]]})
    expense = await post(
        client,
        friend_h,
        "/splits",
        {"group_id": group["id"], "title": "Villa", "amount": "1200", "account_id": acc},
    )
    assert await balance_of(client, friend_h, acc) == Decimal("8800")
    return {
        "owner": owner,
        "owner_h": owner_h,
        "friend": friend,
        "friend_h": friend_h,
        "account": acc,
        "group": group["id"],
        "expense": expense["id"],
    }


async def assert_became_ordinary_expense(client: httpx.AsyncClient, w: dict[str, Any]) -> None:
    """The friend's payment is still in their ledger, and is now theirs to change or delete."""
    [tx] = await get(client, w["friend_h"], "/transactions")
    assert tx["type"] == "expense" and tx["split_expense_id"] is None
    assert await balance_of(client, w["friend_h"], w["account"]) == Decimal("8800")
    edited = await client.patch(
        f"/transactions/{tx['id']}", headers=w["friend_h"], json={"amount": "1000"}
    )
    assert edited.status_code == 200, edited.text
    assert await balance_of(client, w["friend_h"], w["account"]) == Decimal("9000")
    deleted = await client.delete(f"/transactions/{tx['id']}", headers=w["friend_h"])
    assert deleted.status_code == 204, deleted.text
    assert await balance_of(client, w["friend_h"], w["account"]) == Decimal("10000")


@pytest.mark.asyncio
async def test_07_deleting_a_group_leaves_no_stuck_payments(
    async_client: httpx.AsyncClient,
) -> None:
    w = await paid_group_expense(async_client, "Group Gone")
    assert (
        await async_client.delete(f"/groups/{w['group']}", headers=w["owner_h"])
    ).status_code == 204
    await assert_became_ordinary_expense(async_client, w)


@pytest.mark.asyncio
async def test_08_nor_does_deleting_the_last_members_account(
    async_client: httpx.AsyncClient,
) -> None:
    w = await paid_group_expense(async_client, "Owner Gone")
    left = await async_client.delete(
        f"/groups/{w['group']}/members/{w['friend']['id']}", headers=w["friend_h"]
    )
    assert left.status_code == 204
    gone = await async_client.post("/auth/me/delete", headers=w["owner_h"], json={"password": PW})
    assert gone.status_code == 200, gone.text
    await assert_became_ordinary_expense(async_client, w)


@pytest.mark.asyncio
async def test_09_deleting_a_group_expense_twice_at_once_refunds_once(
    async_client: httpx.AsyncClient,
) -> None:
    w = await paid_group_expense(async_client, "Double Refund")
    taps = await asyncio.gather(
        *(async_client.delete(f"/splits/{w['expense']}", headers=w["friend_h"]) for _ in range(4))
    )
    assert sorted(r.status_code for r in taps) == [204, 404, 404, 404]
    assert await balance_of(async_client, w["friend_h"], w["account"]) == Decimal("10000")
    assert await get(async_client, w["friend_h"], "/transactions") == []


@pytest.mark.asyncio
async def test_10_editing_a_group_expense_updates_its_payment(
    async_client: httpx.AsyncClient,
) -> None:
    w = await paid_group_expense(async_client, "Edit Split")
    url = f"/splits/{w['expense']}"
    edited = await async_client.patch(
        url,
        headers=w["friend_h"],
        # The same amount is fine; without an offset the time is India's
        json={"title": "Beach villa", "notes": "2 nights", "date": "2026-10-01T00:30:00"}
        | {"amount": "1200.00"},
    )
    assert edited.status_code == 200, edited.text
    [tx] = await get(async_client, w["friend_h"], "/transactions")
    assert (tx["description"], tx["notes"]) == ("Beach villa", "2 nights")
    when = datetime.fromisoformat(tx["transaction_date"])
    assert when == datetime(2026, 9, 30, 19, 0, tzinfo=UTC)

    # Changing the amount used to be ignored without a word
    refused = await async_client.patch(url, headers=w["friend_h"], json={"amount": "900"})
    assert refused.status_code == 400
    assert (await get(async_client, w["friend_h"], url))["amount"] == "1200.00"


@pytest.mark.asyncio
async def test_11_someone_listed_twice_has_one_share(async_client: httpx.AsyncClient) -> None:
    me, headers, _ = await register(async_client, "Listed Twice")
    friend, _, _ = await register(async_client, "Listed Once")
    for body in (
        {"split_type": "equal"},
        {
            "split_type": "itemwise",
            "items": [
                {
                    "title": "Thali",
                    "amount": "900",
                    "member_ids": [me["id"], me["id"], friend["id"]],
                }
            ],
        },
    ):
        expense = await post(
            async_client,
            headers,
            "/splits",
            {
                "title": "Lunch",
                "amount": "900",
                "member_ids": [me["id"], me["id"], friend["id"]],
                **body,
            },
        )
        assert {k: Decimal(v) for k, v in expense["shares"].items()} == {
            me["id"]: Decimal("450"),
            friend["id"]: Decimal("450"),
        }


@pytest.mark.asyncio
async def test_12_a_closed_book_cannot_pay_for_a_group(async_client: httpx.AsyncClient) -> None:
    me, headers, _ = await register(async_client, "Closed Book")
    book = await post(async_client, headers, "/books", {"name": "Shop"})
    acc = await new_account(async_client, headers, "Shop HDFC", book_id=book["id"])
    closed = await async_client.patch(
        f"/books/{book['id']}", headers=headers, json={"archived": True}
    )
    assert closed.status_code == 200
    resp = await async_client.post(
        "/splits",
        headers=headers,
        json={"title": "Lunch", "amount": "900", "member_ids": [me["id"]], "account_id": acc},
    )
    assert resp.status_code == 400 and "closed book" in resp.json()["detail"]
    assert await balance_of(async_client, headers, acc) == Decimal("10000")


@pytest.mark.asyncio
async def test_13_people_keep_their_colour(async_client: httpx.AsyncClient) -> None:
    _, headers, _ = await register(async_client, "Host")
    group = await post(async_client, headers, "/groups", {"name": "Flat"})
    seen: dict[str, str] = {}
    # Names that sort before the ones already there
    for name in ("Zoya", "Meera", "Aman"):
        _, _, email = await register(async_client, name)
        await post(async_client, headers, f"/groups/{group['id']}/members", {"email": email})
        people = await get(async_client, headers, "/people")
        assert [p["name"] for p in people] == sorted(p["name"] for p in people)
        for person in people:
            assert seen.setdefault(person["id"], person["avatar_tone"]) == person["avatar_tone"]
    assert len(seen) == 3


# ==============================================================================
# 3. DATES
# ==============================================================================


@pytest.mark.asyncio
async def test_14_a_bill_due_on_the_31st_stays_on_the_31st(async_client: httpx.AsyncClient) -> None:
    _, headers, _ = await register(async_client, "Month End")
    acc = await new_account(async_client, headers, "HDFC")
    rent = await post(
        async_client,
        headers,
        "/recurring",
        {
            "title": "Rent",
            "amount": "100",
            "account_id": acc,
            "next_due_date": "2026-11-30",
            "anchor_day": 31,
        },
    )
    url = f"/recurring/{rent['id']}"

    async def edit(**body: Any) -> dict:
        resp = await async_client.patch(url, headers=headers, json=body)
        assert resp.status_code == 200, resp.text
        return resp.json()

    # Saving the same date again (an edit of anything else) doesn't make it the 30th
    assert (await edit(next_due_date="2026-11-30", amount="120"))["anchor_day"] == 31
    paid = await async_client.post(f"{url}/trigger", headers=headers, json={})
    assert paid.json()["new_due_date"] == "2026-12-31"

    # Moving it to the 30th does, and so does choosing the 31st in a month without one
    assert (await edit(next_due_date="2026-12-30"))["anchor_day"] == 30
    assert (await edit(next_due_date="2027-02-28", anchor_day=31))["anchor_day"] == 31
    assert (await edit(next_due_date="2027-02-28", anchor_day=28))["anchor_day"] == 28


class HalfPastOneInIndia(datetime):
    """1 November, 1:30 am in India: still 31 October on a server that runs on UTC."""

    @classmethod
    def now(cls, tz: Any = None) -> datetime:  # type: ignore[override]
        instant = datetime(2026, 10, 31, 20, 0, tzinfo=UTC)
        return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)


@pytest.mark.asyncio
async def test_15_today_is_indias_not_the_servers(
    async_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, headers, _ = await register(async_client, "Night Owl")
    acc = await new_account(async_client, headers, "HDFC")
    monkeypatch.setattr(periods, "datetime", HalfPastOneInIndia)
    assert periods.local_today() == date(2026, 11, 1)

    budget = await post(async_client, headers, "/budgets", {"amount": "5000"})
    assert budget["month"] == "2026-11"
    assert (await get(async_client, headers, "/budgets/summary"))["month"] == "2026-11"
    assert (await get(async_client, headers, "/recurring/summary"))["month"] == "2026-11"

    goal = await post(
        async_client,
        headers,
        "/goals",
        {"name": "Trip", "target_amount": "100", "target_date": "2027-12-31"},
    )
    goal = await post(async_client, headers, f"/goals/{goal['id']}/contributions", {"amount": "10"})
    assert goal["contributions"][0]["date"] == "2026-11-01"

    # A bill due on the 1st is booked on the 1st, not half a day later
    await post(
        async_client,
        headers,
        "/recurring",
        {
            "title": "Rent",
            "amount": "100",
            "account_id": acc,
            "next_due_date": "2026-11-01",
            "auto_pay": True,
        },
    )
    run = await post(async_client, headers, "/recurring/process-due", {})
    assert run["executed_count"] == 1


@pytest.mark.asyncio
async def test_16_an_emi_with_empty_details_can_still_be_paid(
    async_client: httpx.AsyncClient,
) -> None:
    _, headers, _ = await register(async_client, "Empty Emi")
    acc = await new_account(async_client, headers, "HDFC")
    emi = await post(
        async_client,
        headers,
        "/recurring",
        {
            "title": "Bike",
            "kind": "emi",
            "amount": "100",
            "account_id": acc,
            "next_due_date": "2026-11-05",
            "metadata_json": {"emi": {"paid": None, "total": 12, "remaining": None}},
        },
    )
    paid = await async_client.post(f"/recurring/{emi['id']}/trigger", headers=headers, json={})
    assert paid.status_code == 200, paid.text
    details = (await get(async_client, headers, f"/recurring/{emi['id']}"))["metadata_json"]["emi"]
    assert details == {"paid": 1, "total": 12, "remaining": "1100.00"}


# ==============================================================================
# 4. BUDGETS
# ==============================================================================


@pytest.mark.asyncio
async def test_17_one_budget_per_category_and_month(async_client: httpx.AsyncClient) -> None:
    _, headers, _ = await register(async_client, "One Budget")
    categories = await get(async_client, headers, "/categories?category_type=expense")
    food, travel = categories[0]["id"], categories[1]["id"]
    october = {"amount": "5000", "month": "2026-10"}

    taps = await asyncio.gather(
        *(
            async_client.post(
                "/budgets/category", headers=headers, json={**october, "category_id": food}
            )
            for _ in range(4)
        )
    )
    assert sorted(r.status_code for r in taps) == [201, 400, 400, 400]

    other = await post(async_client, headers, "/budgets", {**october, "category_id": travel})
    # Neither moving it to the taken category nor back to a taken month may double the limit
    clash = await async_client.patch(
        f"/budgets/{other['id']}", headers=headers, json={"category_id": food}
    )
    assert clash.status_code == 400
    november = await async_client.patch(
        f"/budgets/{other['id']}", headers=headers, json={"category_id": food, "month": "2026-11"}
    )
    assert november.status_code == 200, november.text
    back = await async_client.patch(
        f"/budgets/{other['id']}", headers=headers, json={"month": "2026-10"}
    )
    assert back.status_code == 400
    summary = await get(async_client, headers, "/budgets/summary?month=2026-10")
    assert Decimal(summary["limit"]) == Decimal("5000")


@pytest.mark.asyncio
async def test_18_the_assistant_knows_the_spending_without_a_budget(
    async_client: httpx.AsyncClient,
) -> None:
    _, headers, _ = await register(async_client, "No Budget")
    acc = await new_account(async_client, headers, "HDFC")
    await post(
        async_client,
        headers,
        "/transactions",
        {"account_id": acc, "amount": "1500", "type": "expense"},
    )
    chat = await post(async_client, headers, "/ai/conversations", {})
    reply = await post(
        async_client,
        headers,
        f"/ai/conversations/{chat['id']}/messages",
        {"content": "How's my budget?"},
    )
    assert "You’ve spent ₹1,500 so far" in reply["assistant_message"]["content"]


# ==============================================================================
# 5. INPUT THAT CAN'T BE STORED
# ==============================================================================


@pytest.mark.asyncio
async def test_19_unstorable_input_is_refused_not_a_server_error() -> None:
    from fastapi_app.main import app

    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        _, headers, _ = await register(client, "Bad Input")
        _, stranger_h, _ = await register(client, "Bad Input Stranger")
        acc = await new_account(client, headers, "HDFC")
        theirs = (await get(client, stranger_h, "/categories"))[0]["id"]
        mine = (await get(client, headers, "/categories"))[0]["id"]
        tx = {"account_id": acc, "amount": "10", "type": "expense"}
        huge = "9" * 20

        refused: list[tuple[str, str, dict, int]] = [
            ("POST", "/transactions", {**tx, "amount": huge}, 422),
            ("POST", "/transactions", {**tx, "description": "Chai\x00"}, 422),
            ("POST", "/transactions", {**tx, "notes": "\x00"}, 422),
            ("POST", "/accounts", {"name": "X", "balance": huge}, 422),
            ("POST", "/accounts", {"name": "X", "balance": f"-{huge}"}, 422),
            ("POST", "/accounts", {"name": "X", "type": "t" * 31}, 422),
            ("POST", "/accounts", {"name": "X", "type": "credit_card", "credit_limit": huge}, 422),
            ("PATCH", f"/accounts/{acc}", {"balance": huge}, 422),
            ("PATCH", f"/accounts/{acc}", {"institution_name": "b" * 101}, 422),
            ("PATCH", f"/accounts/{acc}", {"account_number_mask": "1" * 21}, 422),
            ("PATCH", f"/categories/{mine}", {"icon": "i" * 51}, 422),
            ("PATCH", f"/categories/{mine}", {"color": "c" * 21}, 422),
            ("POST", "/categories", {"name": "Child", "parent_id": theirs}, 404),
            ("POST", "/categories", {"name": "Child", "parent_id": str(uuid.uuid4())}, 404),
            ("POST", "/budgets", {"amount": "10", "month": "0000-01"}, 422),
            ("GET", "/budgets/summary?month=0000-01", {}, 422),
            ("GET", "/budgets/summary?month=october", {}, 422),
            ("GET", "/budgets?month=october", {}, 422),
            ("GET", "/recurring?month=0000-01", {}, 422),
            ("GET", "/reports/monthly?month=9999-12", {}, 422),
        ]
        for method, url, body, expected in refused:
            resp = await client.request(method, url, headers=headers, json=body or None)
            assert resp.status_code == expected, (method, url, body, resp.status_code, resp.text)
            assert resp.json()["detail"]
        # The balance may not grow past what its column holds either
        for amount, expected in (("9999999999999.99", 422), ("100", 201)):
            resp = await client.post(
                "/transactions", headers=headers, json={**tx, "type": "income", "amount": amount}
            )
            assert resp.status_code == expected, resp.text
        assert await balance_of(client, headers, acc) == Decimal("10100")


@pytest.mark.asyncio
async def test_20_a_name_needs_more_than_spaces(async_client: httpx.AsyncClient) -> None:
    for name in ("    ", " a "):
        resp = await async_client.post(
            "/auth/register",
            json={"name": name, "email": f"blank_{uuid.uuid4().hex[:8]}@dhan.com", "password": PW},
        )
        assert resp.status_code == 422, resp.text


# ==============================================================================
# 6. ACCOUNTS AND SERVER
# ==============================================================================


@pytest.mark.asyncio
async def test_21_using_one_reset_code_ends_the_others(
    async_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    codes: list[str] = []
    monkeypatch.setattr(
        auth_service, "send_password_reset", lambda _email, code: codes.append(code)
    )
    _, _, email = await register(async_client, "Two Codes")
    for _ in range(2):
        await async_client.post("/auth/forgot-password", json={"email": email})
    first, second = codes
    used = await async_client.post(
        "/auth/reset-password", json={"token": second, "new_password": "NewPassword123!"}
    )
    assert used.status_code == 200
    replay = await async_client.post(
        "/auth/reset-password", json={"token": first, "new_password": "Attacker123!"}
    )
    assert replay.status_code == 400
    login = await async_client.post(
        "/auth/login", json={"email": email, "password": "NewPassword123!"}
    )
    assert login.status_code == 200


@pytest.mark.asyncio
@pytest.mark.skipif(
    not (STATIC_DIR / "downloads" / "dhan.apk").exists(), reason="no APK in this checkout"
)
async def test_22_a_new_apk_is_not_hidden_by_the_cache(async_client: httpx.AsyncClient) -> None:
    async with async_client.stream("GET", "/downloads/dhan.apk") as resp:
        assert resp.status_code == 200
        assert resp.headers["cache-control"] == "no-cache"
    assert (await async_client.get("/health")).headers["cache-control"] == "no-store"


def test_23_the_rate_limiter_forgets_quiet_addresses(monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi_app.core import rate_limit

    now = 1000.0
    monkeypatch.setattr(rate_limit.time, "monotonic", lambda: now)
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    limiter = RateLimiter("test", limit=2, window=60)
    for n in range(500):
        limiter.hit(f"10.0.0.{n}")
    assert len(limiter._events) == 500
    now += 61
    limiter.hit("10.0.1.1")
    assert list(limiter._events) == ["10.0.1.1"]
    # ...while an address still inside its window keeps its count
    limiter.hit("10.0.1.1")
    assert limiter.retry_after("10.0.1.1") > 0


# ==============================================================================
# 7. SENT TWICE, AND SPLIT LATER
# ==============================================================================


@pytest.mark.asyncio
async def test_24_an_entry_sent_again_is_recorded_once(async_client: httpx.AsyncClient) -> None:
    """The server was asleep, so the app gave up waiting and the user pressed Save again."""
    _, headers, _ = await register(async_client, "Lost Answer")
    a = await new_account(async_client, headers, "HDFC")
    b = await new_account(async_client, headers, "Paytm")
    entry = {"account_id": a, "amount": "450.50", "type": "expense", "description": "Lunch"}
    move = {"account_id": a, "destination_account_id": b, "amount": "1000", "type": "transfer"}
    for body in (entry, move):
        same = {**body, "id": str(uuid.uuid4())}
        tries = await asyncio.gather(
            *(async_client.post("/transactions", headers=headers, json=same) for _ in range(4))
        )
        tries.append(await async_client.post("/transactions", headers=headers, json=same))
        assert [r.status_code for r in tries] == [201] * 5, [r.text for r in tries]
        assert {r.json()["id"] for r in tries} == {same["id"]}
    assert len(await get(async_client, headers, "/transactions")) == 2
    assert await balance_of(async_client, headers, a) == Decimal("8549.50")
    assert await balance_of(async_client, headers, b) == Decimal("11000")

    # Without an id (older versions of the app) every request is an entry of its own
    for _ in range(2):
        await post(async_client, headers, "/transactions", entry)
    assert len(await get(async_client, headers, "/transactions")) == 4

    # Nobody gets to see an entry by sending its id
    _, other, _ = await register(async_client, "Someone Else")
    theirs = {**entry, "account_id": await new_account(async_client, other, "SBI")}
    taken = await async_client.post(
        "/transactions", headers=other, json={**theirs, "id": same["id"]}
    )
    assert taken.status_code == 409 and "Lunch" not in taken.text


@pytest.mark.asyncio
async def test_25_splitting_an_expense_takes_its_place(async_client: httpx.AsyncClient) -> None:
    """The money left the account once: as an expense first, as the group's payment from then on."""
    _, headers, _ = await register(async_client, "Split Later")
    friend, friend_h, _ = await register(async_client, "Split Friend")
    hdfc = await new_account(async_client, headers, "HDFC")
    paytm = await new_account(async_client, headers, "Paytm")
    group = await post(
        async_client, headers, "/groups", {"name": "Goa", "member_ids": [friend["id"]]}
    )

    async def spend(**extra: Any) -> str:
        body = {"account_id": hdfc, "amount": "450.50", "type": "expense", **extra}
        return (await post(async_client, headers, "/transactions", body))["id"]

    dinner = await spend(
        description="Dinner", notes="Fish", transaction_date="2026-09-12T20:15:00+05:30"
    )
    split = {
        "id": str(uuid.uuid4()),
        "group_id": group["id"],
        "title": "Dinner",
        "amount": "450.50",
        "account_id": hdfc,
        "replaces_transaction_id": dinner,
    }
    tries = await asyncio.gather(
        *(async_client.post("/splits", headers=headers, json=split) for _ in range(3))
    )
    assert [r.status_code for r in tries] == [201] * 3, [r.text for r in tries]
    [payment] = await get(async_client, headers, "/transactions")
    assert payment["type"] == "split" and payment["split_expense_id"] == split["id"]
    assert payment["notes"] == "Fish"
    assert datetime.fromisoformat(payment["transaction_date"]) == datetime(
        2026, 9, 12, 14, 45, tzinfo=UTC
    )
    assert await balance_of(async_client, headers, hdfc) == Decimal("9549.50")
    position = await get(async_client, headers, f"/groups/{group['id']}/balances")
    assert Decimal(position["owed"]) == Decimal("225.25")

    # Paid from another account after all: the first one gets its money back
    taxi = await spend(description="Taxi")
    moved = {**split, "id": str(uuid.uuid4()), "replaces_transaction_id": taxi, "account_id": paytm}
    await post(async_client, headers, "/splits", moved)
    assert await balance_of(async_client, headers, hdfc) == Decimal("9549.50")
    assert await balance_of(async_client, headers, paytm) == Decimal("9549.50")

    # What can't be replaced is refused, and nothing changes
    before = await get(async_client, headers, "/transactions")
    salary = await spend(type="income")
    snack = await spend(description="Snack")
    fresh = {**split, "id": None}
    friends = await new_account(async_client, friend_h, "SBI")
    refused = [
        (headers, {**fresh, "replaces_transaction_id": salary}, 400),
        (headers, {**fresh, "replaces_transaction_id": payment["id"]}, 400),
        (headers, {**fresh, "replaces_transaction_id": snack, "account_id": None}, 400),
        (headers, {**fresh, "replaces_transaction_id": snack, "paid_by_id": friend["id"]}, 400),
        (headers, {**fresh, "replaces_transaction_id": dinner}, 404),
        (friend_h, {**fresh, "replaces_transaction_id": snack, "account_id": friends}, 404),
    ]
    for who, body, status in refused:
        resp = await async_client.post("/splits", headers=who, json=body)
        assert resp.status_code == status, (body, resp.text)
    after = await get(async_client, headers, "/transactions")
    assert {t["id"] for t in after} == {t["id"] for t in before} | {salary, snack}
    assert await balance_of(async_client, headers, hdfc) == Decimal("9549.50")


@pytest.mark.asyncio
async def test_26_someone_who_left_keeps_a_name(async_client: httpx.AsyncClient) -> None:
    """Old expenses still name the person who left, but only to people who shared them."""
    _, headers, _ = await register(async_client, "Group Owner")
    friend, friend_h, _ = await register(async_client, "Gone Friend")
    _, stranger_h, _ = await register(async_client, "Some Stranger")
    group = await post(
        async_client, headers, "/groups", {"name": "Flat", "member_ids": [friend["id"]]}
    )
    dinner = {"group_id": group["id"], "title": "Dinner", "amount": "100"}
    await post(async_client, headers, "/splits", dinner)
    me = (await get(async_client, headers, "/auth/me"))["id"]
    settled = {"payer_id": friend["id"], "payee_id": me, "amount": "50", "group_id": group["id"]}
    await post(async_client, friend_h, "/settlements", settled)
    left = await async_client.delete(
        f"/groups/{group['id']}/members/{friend['id']}", headers=headers
    )
    assert left.status_code == 204, left.text

    async def people(who: dict[str, str]) -> list[str]:
        return [p["name"] for p in await get(async_client, who, "/people")]

    assert await people(headers) == ["Gone Friend"]
    assert await people(friend_h) == ["Group Owner"]
    assert await people(stranger_h) == []
