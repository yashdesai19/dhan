"""Books: a business kept apart from personal money, with its own categories and strict ownership."""

import uuid

import httpx
import pytest


async def login(client: httpx.AsyncClient, name: str) -> dict:
    resp = await client.post(
        "/auth/register",
        json={
            "name": name,
            "email": f"{name.lower()}_{uuid.uuid4().hex[:6]}@dhan.com",
            "password": "SecurePassword123!",
        },
    )
    assert resp.status_code == 201
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.mark.asyncio
async def test_create_book_adds_cash_account(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    book = (await async_client.post("/books", headers=headers, json={"name": "Shop"})).json()
    accounts = (await async_client.get("/accounts", headers=headers)).json()
    in_book = [a["name"] for a in accounts if a["book_id"] == book["id"]]
    assert in_book == ["Shop Cash"]
    # The cash account every new user starts with stays personal
    assert all(a["book_id"] is None for a in accounts if a["name"] != "Shop Cash")


@pytest.mark.asyncio
async def test_duplicate_book_name_rejected(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    await async_client.post("/books", headers=headers, json={"name": "Shop"})
    resp = await async_client.post("/books", headers=headers, json={"name": "shop"})
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_account_without_book_stays_personal(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    resp = await async_client.post("/accounts", headers=headers, json={"name": "HDFC"})
    assert resp.json()["book_id"] is None


@pytest.mark.asyncio
async def test_cannot_use_another_users_book(async_client: httpx.AsyncClient) -> None:
    alice = await login(async_client, "Alice")
    bob = await login(async_client, "Bob")
    book = (await async_client.post("/books", headers=alice, json={"name": "Shop"})).json()
    create = await async_client.post(
        "/accounts", headers=bob, json={"name": "X", "book_id": book["id"]}
    )
    assert create.status_code == 404
    account = (await async_client.post("/accounts", headers=bob, json={"name": "Y"})).json()
    patch = await async_client.patch(
        f"/accounts/{account['id']}", headers=bob, json={"book_id": book["id"]}
    )
    assert patch.status_code == 404


# ---------------------------------------------------------------- helpers


async def new_book(client: httpx.AsyncClient, headers: dict, name: str) -> dict:
    resp = await client.post("/books", headers=headers, json={"name": name})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def account_named(client: httpx.AsyncClient, headers: dict, name: str) -> dict:
    resp = await client.get("/accounts?include_archived=true", headers=headers)
    return next(a for a in resp.json() if a["name"] == name)


async def categories_of(client: httpx.AsyncClient, headers: dict, book_id: str | None) -> dict:
    """{name: category} for one book, own categories only."""
    rows = (await client.get("/categories", headers=headers)).json()
    return {c["name"]: c for c in rows if c["user_id"] and c["book_id"] == book_id}


async def add_entry(client: httpx.AsyncClient, headers: dict, **fields: object) -> dict:
    payload = {"type": "expense", "transaction_date": "2026-12-10T12:00:00+05:30", **fields}
    resp = await client.post("/transactions", headers=headers, json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


# ---------------------------------------------------------------- categories per book


@pytest.mark.asyncio
async def test_each_book_has_its_own_categories(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    shop = await new_book(async_client, headers, "Shop")
    cafe = await new_book(async_client, headers, "Cafe")
    in_shop = await categories_of(async_client, headers, shop["id"])
    in_cafe = await categories_of(async_client, headers, cafe["id"])
    assert list(in_shop) == list(in_cafe) and len(in_shop) == 9
    assert {c["id"] for c in in_shop.values()}.isdisjoint(c["id"] for c in in_cafe.values())
    # Personal keeps the everyday ones, in the order the entry screens show them
    personal = await categories_of(async_client, headers, None)
    assert list(personal)[:3] == ["Food", "Transport", "Shopping"]
    assert "Sales" not in personal

    # Renaming in one book leaves the other alone
    renamed = await async_client.patch(
        f"/categories/{in_shop['Sales']['id']}", headers=headers, json={"name": "Counter sales"}
    )
    assert renamed.status_code == 200
    assert "Counter sales" in await categories_of(async_client, headers, shop["id"])
    assert "Sales" in await categories_of(async_client, headers, cafe["id"])

    # The same name is fine in two books, but not twice in one
    for book_id, expected in ((shop["id"], 201), (cafe["id"], 201), (shop["id"], 400)):
        resp = await async_client.post(
            "/categories",
            headers=headers,
            json={"name": "Packaging", "category_type": "expense", "book_id": book_id},
        )
        assert resp.status_code == expected, resp.text


@pytest.mark.asyncio
async def test_renaming_a_category_renames_entries_called_after_it(
    async_client: httpx.AsyncClient,
) -> None:
    headers = await login(async_client, "Owner")
    shop = await new_book(async_client, headers, "Shop")
    cash = await account_named(async_client, headers, "Shop Cash")
    stock = (await categories_of(async_client, headers, shop["id"]))["Stock purchase"]
    # The app titles an entry "Stock" (the short label) when no title is typed
    untitled = await add_entry(
        async_client,
        headers,
        account_id=cash["id"],
        category_id=stock["id"],
        amount="100",
        description="Stock",
    )
    titled = await add_entry(
        async_client,
        headers,
        account_id=cash["id"],
        category_id=stock["id"],
        amount="200",
        description="Rice, 50 kg",
    )
    resp = await async_client.patch(
        f"/categories/{stock['id']}", headers=headers, json={"name": "Raw material"}
    )
    assert resp.status_code == 200
    by_id = {
        t["id"]: t["description"]
        for t in (await async_client.get("/transactions", headers=headers)).json()
    }
    assert by_id[untitled["id"]] == "Raw material"
    assert by_id[titled["id"]] == "Rice, 50 kg"


@pytest.mark.asyncio
async def test_removed_category_stays_on_entries_and_can_come_back(
    async_client: httpx.AsyncClient,
) -> None:
    headers = await login(async_client, "Owner")
    shop = await new_book(async_client, headers, "Shop")
    cash = await account_named(async_client, headers, "Shop Cash")
    rent = (await categories_of(async_client, headers, shop["id"]))["Shop rent"]
    entry = await add_entry(
        async_client, headers, account_id=cash["id"], category_id=rent["id"], amount="900"
    )
    removed = await async_client.patch(
        f"/categories/{rent['id']}", headers=headers, json={"is_active": False}
    )
    assert removed.json()["is_active"] is False
    kept = (await async_client.get(f"/transactions/{entry['id']}", headers=headers)).json()
    assert kept["category_id"] == rent["id"]

    # Another category may take the name meanwhile; then the removed one can't come back as is
    utilities = (await categories_of(async_client, headers, shop["id"]))["Utilities"]
    taken = await async_client.patch(
        f"/categories/{utilities['id']}", headers=headers, json={"name": "Shop rent"}
    )
    assert taken.status_code == 200
    back = await async_client.patch(
        f"/categories/{rent['id']}", headers=headers, json={"is_active": True}
    )
    assert back.status_code == 400
    await async_client.patch(
        f"/categories/{utilities['id']}", headers=headers, json={"name": "Utilities"}
    )

    # Adding a removed name again brings the same category back
    again = await async_client.post(
        "/categories",
        headers=headers,
        json={"name": "shop rent", "category_type": "expense", "book_id": shop["id"]},
    )
    assert again.status_code == 201
    assert again.json()["id"] == rent["id"] and again.json()["is_active"] is True


@pytest.mark.asyncio
async def test_older_app_versions_can_still_create_a_book(async_client: httpx.AsyncClient) -> None:
    """They post the business categories themselves first, without a book, and ignore a 400."""
    headers = await login(async_client, "Owner")
    old_style = await async_client.post(
        "/categories", headers=headers, json={"name": "Sales", "category_type": "income"}
    )
    assert old_style.status_code == 400
    shop = await new_book(async_client, headers, "Shop")
    assert "Sales" in await categories_of(async_client, headers, shop["id"])
    assert "Sales" not in await categories_of(async_client, headers, None)
    # Someone who does want it in Personal can have it: newer versions always name the book
    asked_for = await async_client.post(
        "/categories",
        headers=headers,
        json={"name": "Sales", "category_type": "income", "book_id": None},
    )
    assert asked_for.status_code == 201


@pytest.mark.asyncio
async def test_cannot_add_a_category_to_another_users_book(
    async_client: httpx.AsyncClient,
) -> None:
    alice = await login(async_client, "Alice")
    bob = await login(async_client, "Bob")
    shop = await new_book(async_client, alice, "Shop")
    resp = await async_client.post(
        "/categories",
        headers=bob,
        json={"name": "Mine now", "category_type": "expense", "book_id": shop["id"]},
    )
    assert resp.status_code == 404
    assert "Mine now" not in await categories_of(async_client, alice, shop["id"])


# ---------------------------------------------------------------- rename, close, reopen


@pytest.mark.asyncio
async def test_rename_book(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    shop = await new_book(async_client, headers, "Shop")
    await new_book(async_client, headers, "Cafe")
    url = f"/books/{shop['id']}"
    renamed = await async_client.patch(url, headers=headers, json={"name": " Sharma Traders "})
    assert renamed.status_code == 200 and renamed.json()["name"] == "Sharma Traders"
    # The account made with the book is called after it
    assert (await account_named(async_client, headers, "Sharma Traders Cash"))["book_id"] == shop[
        "id"
    ]
    # Same book, different case: not a clash with itself
    assert (
        await async_client.patch(url, headers=headers, json={"name": "SHARMA TRADERS"})
    ).status_code == 200
    assert (
        await async_client.patch(url, headers=headers, json={"name": "cafe"})
    ).status_code == 400
    assert (await async_client.patch(url, headers=headers, json={"name": "  "})).status_code == 422


@pytest.mark.asyncio
async def test_renaming_a_book_leaves_a_renamed_cash_account_alone(
    async_client: httpx.AsyncClient,
) -> None:
    headers = await login(async_client, "Owner")
    shop = await new_book(async_client, headers, "Shop")
    cash = await account_named(async_client, headers, "Shop Cash")
    await async_client.patch(f"/accounts/{cash['id']}", headers=headers, json={"name": "Galla"})
    await async_client.patch(f"/books/{shop['id']}", headers=headers, json={"name": "Store"})
    assert (await account_named(async_client, headers, "Galla"))["id"] == cash["id"]


@pytest.mark.asyncio
async def test_closed_book_is_out_of_every_list_and_total_until_reopened(
    async_client: httpx.AsyncClient,
) -> None:
    headers = await login(async_client, "Owner")
    shop = await new_book(async_client, headers, "Shop")
    till = await account_named(async_client, headers, "Shop Cash")
    wallet = await account_named(async_client, headers, "Cash")
    cats = await categories_of(async_client, headers, shop["id"])
    await add_entry(
        async_client,
        headers,
        account_id=till["id"],
        category_id=cats["Sales"]["id"],
        amount="5000",
        type="income",
    )
    await add_entry(
        async_client,
        headers,
        account_id=till["id"],
        category_id=cats["Shop rent"]["id"],
        amount="900",
    )
    home = await add_entry(async_client, headers, account_id=wallet["id"], amount="80")
    moved = await add_entry(
        async_client,
        headers,
        account_id=till["id"],
        destination_account_id=wallet["id"],
        amount="1000",
        type="transfer",
    )
    bill = await async_client.post(
        "/recurring",
        headers=headers,
        json={
            "title": "Shop rent",
            "kind": "bill",
            "amount": "900",
            "account_id": till["id"],
            "next_due_date": "2027-01-05",
        },
    )
    assert bill.status_code == 201, bill.text

    async def picture() -> dict:
        async def get(url: str):
            resp = await async_client.get(url, headers=headers)
            assert resp.status_code == 200, resp.text
            return resp.json()

        month = await get("/reports/monthly?month=2026-12&months=1")
        worth = await get("/net-worth")
        return {
            "books": [b["name"] for b in await get("/books")],
            "live": sorted(a["name"] for a in await get("/accounts") if not a["archived"]),
            "entries": {t["id"] for t in await get("/transactions")},
            "income": month["income"],
            "spent": month["spent"],
            "category_total": (await get("/reports/categories?month=2026-12"))["total"],
            "day_total": (await get("/reports/daily?month=2026-12"))["total_spent"],
            "worth": worth["net_worth"],
            "worth_accounts": sorted(a["name"] for a in worth["accounts"]),
            "bills": len(await get("/recurring")),
            "bills_due": (await get("/recurring/summary?month=2027-01"))["outgoing_count"],
        }

    before = await picture()
    assert before["books"] == ["Shop"] and before["live"] == ["Cash", "Shop Cash"]
    assert (before["income"], before["spent"]) == ("5000.00", "980.00")
    assert before["worth"] == "4020.00" and before["bills"] == 1

    closed = await async_client.patch(
        f"/books/{shop['id']}", headers=headers, json={"archived": True}
    )
    assert closed.status_code == 200 and closed.json()["archived"] is True
    after = await picture()
    assert after["books"] == [] and after["live"] == ["Cash"]
    # Only the wallet's own entry and the money it received from the shop are left
    assert after["entries"] == {home["id"], moved["id"]}
    assert (after["income"], after["spent"]) == ("0.00", "80.00")
    assert after["category_total"] == after["day_total"] == "80.00"
    assert after["worth"] == "920.00" and after["worth_accounts"] == ["Cash"]
    assert after["bills"] == 0 and after["bills_due"] == 0
    listed = await async_client.get("/books?include_archived=true", headers=headers)
    assert [(b["name"], b["archived"]) for b in listed.json()] == [("Shop", True)]
    put_away = await account_named(async_client, headers, "Shop Cash")
    assert put_away["archived"] is True and put_away["in_closed_book"] is True

    # Nothing new can go into it, in either direction
    for payload in (
        {"account_id": till["id"], "type": "income", "amount": "1"},
        {
            "account_id": wallet["id"],
            "destination_account_id": till["id"],
            "type": "transfer",
            "amount": "1",
        },
    ):
        resp = await async_client.post("/transactions", headers=headers, json=payload)
        assert resp.status_code == 400, resp.text
    sneaky = await async_client.patch(
        f"/transactions/{home['id']}", headers=headers, json={"account_id": till["id"]}
    )
    assert sneaky.status_code == 400
    # A transfer that already touches it can still be corrected
    fixed = await async_client.patch(
        f"/transactions/{moved['id']}", headers=headers, json={"amount": "1000"}
    )
    assert fixed.status_code == 200

    reopened = await async_client.patch(
        f"/books/{shop['id']}", headers=headers, json={"archived": False}
    )
    assert reopened.status_code == 200
    assert await picture() == before


@pytest.mark.asyncio
async def test_a_closed_books_name_can_be_used_again(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    old = await new_book(async_client, headers, "Shop")
    await async_client.patch(f"/books/{old['id']}", headers=headers, json={"archived": True})
    new = await new_book(async_client, headers, "Shop")
    accounts = (await async_client.get("/accounts", headers=headers)).json()
    # The new one is ready to use even though the closed one has an account of the same name
    assert [a["name"] for a in accounts if a["book_id"] == new["id"]] == ["Shop Cash"]
    clash = await async_client.patch(
        f"/books/{old['id']}", headers=headers, json={"archived": False}
    )
    assert clash.status_code == 400
    fine = await async_client.patch(
        f"/books/{old['id']}", headers=headers, json={"archived": False, "name": "Old shop"}
    )
    assert fine.status_code == 200


@pytest.mark.asyncio
async def test_a_new_book_always_gets_a_cash_account(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    await async_client.post("/accounts", headers=headers, json={"name": "Shop Cash"})
    shop = await new_book(async_client, headers, "Shop")
    accounts = (await async_client.get("/accounts", headers=headers)).json()
    assert [a["name"] for a in accounts if a["book_id"] == shop["id"]] == ["Shop Cash 2"]


@pytest.mark.asyncio
async def test_cannot_change_another_users_book(async_client: httpx.AsyncClient) -> None:
    alice = await login(async_client, "Alice")
    bob = await login(async_client, "Bob")
    shop = await new_book(async_client, alice, "Shop")
    for change in ({"name": "Bob's"}, {"archived": True}):
        resp = await async_client.patch(f"/books/{shop['id']}", headers=bob, json=change)
        assert resp.status_code == 404
    mine = (await async_client.get("/books", headers=alice)).json()
    assert [(b["name"], b["archived"]) for b in mine] == [("Shop", False)]


# ---------------------------------------------------------------- accounts and entries


@pytest.mark.asyncio
async def test_account_details_survive_a_round_trip(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    card = (
        await async_client.post(
            "/accounts",
            headers=headers,
            json={
                "name": "Card",
                "type": "credit_card",
                "balance": "-3000",
                "institution_name": "HDFC Bank",
                "account_number_mask": "4321",
                "credit_limit": "50000",
                "due_date": 5,
            },
        )
    ).json()
    assert (card["institution_name"], card["account_number_mask"]) == ("HDFC Bank", "4321")
    url = f"/accounts/{card['id']}"
    renamed = (await async_client.patch(url, headers=headers, json={"name": "card"})).json()
    assert renamed["name"] == "card" and renamed["balance"] == "-3000.00"
    assert renamed["credit_limit"] == "50000.00" and renamed["due_date"] == 5
    cleared = (
        await async_client.patch(
            url, headers=headers, json={"credit_limit": None, "due_date": None}
        )
    ).json()
    assert cleared["credit_limit"] is None and cleared["due_date"] is None


@pytest.mark.asyncio
async def test_restoring_an_account_whose_name_was_reused(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    old = (await async_client.post("/accounts", headers=headers, json={"name": "HDFC"})).json()
    await async_client.post(f"/accounts/{old['id']}/archive", headers=headers)
    await async_client.post("/accounts", headers=headers, json={"name": "HDFC"})
    url = f"/accounts/{old['id']}"
    clash = await async_client.patch(url, headers=headers, json={"archived": False})
    assert clash.status_code == 400
    fine = await async_client.patch(
        url, headers=headers, json={"archived": False, "name": "Old HDFC"}
    )
    assert fine.status_code == 200 and fine.json()["archived"] is False


@pytest.mark.asyncio
async def test_every_part_of_an_entry_can_be_changed(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    shop = await new_book(async_client, headers, "Shop")
    till = await account_named(async_client, headers, "Shop Cash")
    wallet = await account_named(async_client, headers, "Cash")
    food = (await categories_of(async_client, headers, None))["Food"]
    sales = (await categories_of(async_client, headers, shop["id"]))["Sales"]
    entry = await add_entry(
        async_client, headers, account_id=wallet["id"], category_id=food["id"], amount="100"
    )
    resp = await async_client.patch(
        f"/transactions/{entry['id']}",
        headers=headers,
        json={
            "type": "income",
            "amount": "99.50",
            "account_id": till["id"],
            "category_id": sales["id"],
            "description": "Walk-in",
            "transaction_date": "2024-03-01T09:30:00+05:30",
            "notes": "paid by UPI",
        },
    )
    assert resp.status_code == 200, resp.text
    changed = resp.json()
    assert (changed["type"], changed["amount"]) == ("income", "99.50")
    assert (changed["account_id"], changed["category_id"]) == (till["id"], sales["id"])
    assert (await account_named(async_client, headers, "Cash"))["balance"] == "0.00"
    assert (await account_named(async_client, headers, "Shop Cash"))["balance"] == "99.50"
    cleared = await async_client.patch(
        f"/transactions/{entry['id']}", headers=headers, json={"category_id": None}
    )
    assert cleared.json()["category_id"] is None
