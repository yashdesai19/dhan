"""Clients: what each was billed and has paid, so what they still owe is always right."""

import asyncio
import uuid
from decimal import Decimal

import httpx
import pytest

from tests.test_books import account_named, add_entry, login, new_book


async def new_client(
    client: httpx.AsyncClient, headers: dict, name: str, book_id: str | None = None
) -> dict:
    resp = await client.post("/clients", headers=headers, json={"name": name, "book_id": book_id})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def add_bill(
    client: httpx.AsyncClient,
    headers: dict,
    client_id: str,
    title: str,
    amount: str,
    day: str = "2026-12-01",
) -> dict:
    resp = await client.post(
        f"/clients/{client_id}/bills",
        headers=headers,
        json={"title": title, "amount": amount, "bill_date": day},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def client_now(client: httpx.AsyncClient, headers: dict, client_id: str) -> dict:
    rows = (await client.get("/clients", headers=headers)).json()
    return next(c for c in rows if c["id"] == client_id)


@pytest.mark.asyncio
async def test_a_bill_moves_no_money_and_a_payment_does(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    book = await new_book(async_client, headers, "Studio")
    cash = await account_named(async_client, headers, "Studio Cash")
    acme = await new_client(async_client, headers, "  Acme  ", book["id"])
    assert (acme["name"], acme["bills"], Decimal(acme["received"])) == ("Acme", [], 0)

    # Added out of order; the oldest bill comes first
    await add_bill(async_client, headers, acme["id"], "App", "20000.50", "2026-12-05")
    await add_bill(async_client, headers, acme["id"], "Website", "50000", "2026-11-01")
    now = await client_now(async_client, headers, acme["id"])
    assert [(b["title"], Decimal(b["amount"])) for b in now["bills"]] == [
        ("Website", 50000),
        ("App", Decimal("20000.50")),
    ]
    assert Decimal(now["received"]) == 0
    assert (await async_client.get("/transactions", headers=headers)).json() == []
    assert (await account_named(async_client, headers, "Studio Cash"))["balance"] == cash["balance"]

    paid = await add_entry(
        async_client,
        headers,
        type="income",
        amount="30000",
        account_id=cash["id"],
        client_id=acme["id"],
        description="Acme",
    )
    assert paid["client_id"] == acme["id"]
    assert Decimal((await client_now(async_client, headers, acme["id"]))["received"]) == 30000
    balance = (await account_named(async_client, headers, "Studio Cash"))["balance"]
    assert Decimal(balance) == Decimal(cash["balance"]) + 30000

    # Correcting or deleting the payment corrects the client too
    url = f"/transactions/{paid['id']}"
    await async_client.patch(url, headers=headers, json={"amount": "25000"})
    assert Decimal((await client_now(async_client, headers, acme["id"]))["received"]) == 25000
    await async_client.delete(url, headers=headers)
    assert Decimal((await client_now(async_client, headers, acme["id"]))["received"]) == 0


@pytest.mark.asyncio
async def test_only_income_has_a_client(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    accounts = (await async_client.get("/accounts", headers=headers)).json()
    account = {"account_id": accounts[0]["id"], "amount": "100"}
    acme = await new_client(async_client, headers, "Acme")
    zen = await new_client(async_client, headers, "Zen")

    spent = await add_entry(async_client, headers, **account, client_id=acme["id"])
    assert spent["client_id"] is None

    paid = await add_entry(async_client, headers, **account, type="income", client_id=acme["id"])
    url = f"/transactions/{paid['id']}"

    async def change(**fields: object) -> str | None:
        resp = await async_client.patch(url, headers=headers, json=fields)
        assert resp.status_code == 200, resp.text
        return resp.json()["client_id"]

    # An app that knows nothing about clients leaves the field out, and nothing is lost
    assert await change(amount="150", notes="UPI") == acme["id"]
    assert await change(client_id=zen["id"]) == zen["id"]
    assert await change(client_id=None) is None
    # An entry corrected to income can get its client at the same time, and loses it going back
    assert await change(type="expense", client_id=acme["id"]) is None
    assert await change(type="income", client_id=acme["id"]) == acme["id"]
    assert await change(type="expense") is None
    assert Decimal((await client_now(async_client, headers, acme["id"]))["received"]) == 0


@pytest.mark.asyncio
async def test_the_same_request_twice_saves_once(async_client: httpx.AsyncClient) -> None:
    alice = await login(async_client, "Alice")
    bob = await login(async_client, "Bob")
    who = {"id": str(uuid.uuid4()), "name": "Acme"}
    both = await asyncio.gather(
        *(async_client.post("/clients", headers=alice, json=who) for _ in range(2))
    )
    assert [r.status_code for r in both] == [201, 201]
    assert [c["id"] for c in (await async_client.get("/clients", headers=alice)).json()] == [
        who["id"]
    ]

    bill = {"id": str(uuid.uuid4()), "title": "Site", "amount": "900", "bill_date": "2026-12-01"}
    url = f"/clients/{who['id']}/bills"
    both = await asyncio.gather(
        *(async_client.post(url, headers=alice, json=bill) for _ in range(2))
    )
    assert [r.status_code for r in both] == [201, 201]
    assert len((await client_now(async_client, alice, who["id"]))["bills"]) == 1

    # Someone else's id is neither theirs to see nor to overwrite
    assert (await async_client.post("/clients", headers=bob, json=who)).status_code == 409
    own = await new_client(async_client, bob, "Mine")
    taken = await async_client.post(f"/clients/{own['id']}/bills", headers=bob, json=bill)
    assert taken.status_code == 409


@pytest.mark.asyncio
async def test_two_clients_of_a_book_cannot_share_a_name(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    studio = await new_book(async_client, headers, "Studio")
    acme = await new_client(async_client, headers, "Acme", studio["id"])

    async def add(name: str, book_id: str | None) -> int:
        payload = {"name": name, "book_id": book_id}
        return (await async_client.post("/clients", headers=headers, json=payload)).status_code

    async def change(client_id: str, **fields: object) -> int:
        url = f"/clients/{client_id}"
        return (await async_client.patch(url, headers=headers, json=fields)).status_code

    assert await add("acme", studio["id"]) == 400
    assert await add("Acme", None) == 201
    zen = await new_client(async_client, headers, "Zen", studio["id"])
    assert await change(zen["id"], name="ACME") == 400
    assert await change(acme["id"], name="ACME") == 200  # its own name, in capitals

    # Moving to a book where the name is taken is refused as well
    personal = next(
        c
        for c in (await async_client.get("/clients", headers=headers)).json()
        if c["book_id"] is None
    )
    assert await change(personal["id"], book_id=studio["id"]) == 400

    # One that was put away doesn't hold on to its name, but can't come back beside its successor
    assert await change(acme["id"], archived=True) == 200
    assert await add("Acme", studio["id"]) == 201
    assert await change(acme["id"], archived=False) == 400
    assert await change(acme["id"], name="Acme Old", archived=False) == 200


@pytest.mark.asyncio
async def test_payments_named_after_a_client_follow_its_new_name(
    async_client: httpx.AsyncClient,
) -> None:
    headers = await login(async_client, "Owner")
    accounts = (await async_client.get("/accounts", headers=headers)).json()
    acme = await new_client(async_client, headers, "Acme")
    paid = {
        "type": "income",
        "amount": "100",
        "account_id": accounts[0]["id"],
        "client_id": acme["id"],
    }
    named = await add_entry(async_client, headers, **paid, description="Acme")
    own_words = await add_entry(async_client, headers, **paid, description="Advance for the site")
    other = await add_entry(
        async_client, headers, **{**paid, "client_id": None}, description="Acme"
    )

    renamed = await async_client.patch(
        f"/clients/{acme['id']}", headers=headers, json={"name": "Acme Ltd"}
    )
    assert renamed.json()["name"] == "Acme Ltd"
    rows = (await async_client.get("/transactions", headers=headers)).json()
    titles = {t["id"]: t["description"] for t in rows}
    assert titles[named["id"]] == "Acme Ltd"
    assert titles[own_words["id"]] == "Advance for the site"
    assert titles[other["id"]] == "Acme"


@pytest.mark.asyncio
async def test_bills_can_be_corrected_and_taken_back(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    acme = await new_client(async_client, headers, "Acme")
    zen = await new_client(async_client, headers, "Zen")
    bill = await add_bill(async_client, headers, acme["id"], "Site", "500")
    url = f"/clients/{acme['id']}/bills/{bill['id']}"

    fixed = await async_client.patch(url, headers=headers, json={"amount": "750.25"})
    assert fixed.status_code == 200
    assert fixed.json() == {**bill, "amount": "750.25"}
    fixed = await async_client.patch(
        url, headers=headers, json={"title": " App ", "bill_date": "2026-10-31"}
    )
    assert (fixed.json()["title"], fixed.json()["bill_date"]) == ("App", "2026-10-31")

    # Only through the client it belongs to
    elsewhere = f"/clients/{zen['id']}/bills/{bill['id']}"
    assert (await async_client.delete(elsewhere, headers=headers)).status_code == 404
    assert (await async_client.delete(url, headers=headers)).status_code == 204
    assert (await async_client.delete(url, headers=headers)).status_code == 404
    assert (await client_now(async_client, headers, acme["id"]))["bills"] == []

    for wrong in (
        {"amount": "0"},
        {"amount": "-5"},
        {"amount": "1.005"},
        {"amount": "99999999999999"},
        {"title": "   "},
        {"bill_date": "someday"},
    ):
        payload = {"title": "Site", "amount": "10", "bill_date": "2026-12-01", **wrong}
        resp = await async_client.post(
            f"/clients/{acme['id']}/bills", headers=headers, json=payload
        )
        assert resp.status_code == 422, wrong
    blank = await async_client.post("/clients", headers=headers, json={"name": "  "})
    assert blank.status_code == 422


@pytest.mark.asyncio
async def test_closing_a_book_loses_nothing(async_client: httpx.AsyncClient) -> None:
    headers = await login(async_client, "Owner")
    studio = await new_book(async_client, headers, "Studio")
    cash = await account_named(async_client, headers, "Studio Cash")
    acme = await new_client(async_client, headers, "Acme", studio["id"])
    await add_entry(
        async_client,
        headers,
        type="income",
        amount="700",
        account_id=cash["id"],
        client_id=acme["id"],
    )
    await async_client.patch(f"/books/{studio['id']}", headers=headers, json={"archived": True})

    # The entry is out of the lists with its book, yet the client did pay it
    assert (await async_client.get("/transactions", headers=headers)).json() == []
    now = await client_now(async_client, headers, acme["id"])
    assert (Decimal(now["received"]), now["book_id"]) == (700, studio["id"])

    # Nobody new goes into a closed book, but who is in it can move out
    refused = await async_client.post(
        "/clients", headers=headers, json={"name": "Zen", "book_id": studio["id"]}
    )
    assert refused.status_code == 404
    moved = await async_client.patch(
        f"/clients/{acme['id']}", headers=headers, json={"book_id": None}
    )
    assert (moved.status_code, moved.json()["book_id"]) == (200, None)


@pytest.mark.asyncio
async def test_nobody_reaches_another_users_clients(async_client: httpx.AsyncClient) -> None:
    alice = await login(async_client, "Alice")
    bob = await login(async_client, "Bob")
    book = await new_book(async_client, alice, "Studio")
    acme = await new_client(async_client, alice, "Acme", book["id"])
    bill = await add_bill(async_client, alice, acme["id"], "Site", "500")
    own = await new_client(async_client, bob, "Mine")
    account = (await async_client.get("/accounts", headers=bob)).json()[0]["id"]
    entry = await add_entry(async_client, bob, type="income", amount="5", account_id=account)

    url = f"/clients/{acme['id']}"
    new_bill = {"title": "X", "amount": "1", "bill_date": "2026-12-01"}
    income = {"type": "income", "amount": "9", "account_id": account, "client_id": acme["id"]}
    for method, path, body, expected in (
        ("PATCH", url, {"name": "Stolen"}, 404),
        ("POST", f"{url}/bills", new_bill, 404),
        ("PATCH", f"{url}/bills/{bill['id']}", {"amount": "1"}, 404),
        ("DELETE", f"{url}/bills/{bill['id']}", None, 404),
        ("PATCH", f"/clients/{own['id']}/bills/{bill['id']}", {"amount": "1"}, 404),
        ("POST", "/clients", {"name": "X", "book_id": book["id"]}, 404),
        ("PATCH", f"/clients/{own['id']}", {"book_id": book["id"]}, 404),
        ("POST", "/transactions", income, 400),
        ("PATCH", f"/transactions/{entry['id']}", {"client_id": acme["id"]}, 400),
    ):
        resp = await async_client.request(method, path, headers=bob, json=body)
        assert resp.status_code == expected, (method, path, resp.text)
        assert "Acme" not in resp.text

    assert [c["id"] for c in (await async_client.get("/clients", headers=bob)).json()] == [
        own["id"]
    ]
    untouched = await client_now(async_client, alice, acme["id"])
    assert (untouched["name"], untouched["bills"]) == ("Acme", [bill])
    assert Decimal(untouched["received"]) == 0
    assert (await async_client.get("/clients")).status_code == 401
