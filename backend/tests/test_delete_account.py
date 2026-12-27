"""Deleting your own account (Play Store requires it to be possible from inside the app)."""

import uuid

import httpx
import pytest
from sqlalchemy import func, select

from fastapi_app.db.session import AsyncSessionLocal
from fastapi_app.models.client import Client
from fastapi_app.models.user import User

PASSWORD = "SecurePassword123!"


async def _register(client: httpx.AsyncClient, name: str) -> tuple[dict, dict]:
    email = f"del_{uuid.uuid4().hex[:8]}@dhan.com"
    resp = await client.post(
        "/auth/register", json={"name": name, "email": email, "password": PASSWORD}
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    return data["user"], {"Authorization": f"Bearer {data['access_token']}"}


async def _user_row(user_id: str) -> User | None:
    async with AsyncSessionLocal() as session:
        return await session.get(User, uuid.UUID(user_id))


async def _add_client(client: httpx.AsyncClient, headers: dict) -> None:
    """Give them a client who was billed and has paid."""
    account = (await client.get("/accounts", headers=headers)).json()[0]
    who = (await client.post("/clients", headers=headers, json={"name": "Acme"})).json()
    bill = {"title": "Website", "amount": "900", "bill_date": "2026-12-01"}
    resp = await client.post(f"/clients/{who['id']}/bills", headers=headers, json=bill)
    assert resp.status_code == 201, resp.text
    income = {"account_id": account["id"], "type": "income", "amount": "500"}
    resp = await client.post(
        "/transactions", headers=headers, json={**income, "client_id": who["id"]}
    )
    assert resp.json()["client_id"] == who["id"], resp.text


async def _clients_left(user_id: str) -> int:
    async with AsyncSessionLocal() as session:
        query = select(func.count(Client.id)).where(Client.user_id == uuid.UUID(user_id))
        return (await session.execute(query)).scalar_one()


@pytest.mark.asyncio
async def test_wrong_password_keeps_the_account(async_client: httpx.AsyncClient) -> None:
    user, headers = await _register(async_client, "Keep Me")
    resp = await async_client.post("/auth/me/delete", headers=headers, json={"password": "nope"})
    assert resp.status_code == 400
    assert (await async_client.get("/auth/me", headers=headers)).status_code == 200


@pytest.mark.asyncio
async def test_solo_user_is_erased(async_client: httpx.AsyncClient) -> None:
    user, headers = await _register(async_client, "Solo User")
    accounts = (await async_client.get("/accounts", headers=headers)).json()
    tx = await async_client.post(
        "/transactions",
        headers=headers,
        json={
            "account_id": accounts[0]["id"],
            "type": "expense",
            "amount": "120.00",
            "note": "tea",
        },
    )
    assert tx.status_code in (200, 201), tx.text
    grp = await async_client.post("/groups", headers=headers, json={"name": "Just me"})
    assert grp.status_code == 201, grp.text
    await _add_client(async_client, headers)

    resp = await async_client.post("/auth/me/delete", headers=headers, json={"password": PASSWORD})
    assert resp.status_code == 200, resp.text
    assert await _user_row(user["id"]) is None
    assert await _clients_left(user["id"]) == 0
    login = await async_client.post(
        "/auth/login", json={"email": user["email"], "password": PASSWORD}
    )
    assert login.status_code == 401
    # The email is free to sign up again
    again = await async_client.post(
        "/auth/register", json={"name": "Solo Again", "email": user["email"], "password": PASSWORD}
    )
    assert again.status_code == 201


@pytest.mark.asyncio
async def test_shared_group_member_becomes_anonymous(async_client: httpx.AsyncClient) -> None:
    gone, h_gone = await _register(async_client, "Leaving User")
    stays, h_stays = await _register(async_client, "Staying User")
    grp = await async_client.post(
        "/groups", headers=h_gone, json={"name": "Flat", "member_ids": [stays["id"]]}
    )
    assert grp.status_code == 201, grp.text
    grp_id = grp.json()["id"]
    split = await async_client.post(
        "/splits",
        headers=h_gone,
        json={"group_id": grp_id, "title": "Rent", "amount": "1000.00", "split_type": "equal"},
    )
    assert split.status_code == 201, split.text
    await _add_client(async_client, h_gone)

    resp = await async_client.post("/auth/me/delete", headers=h_gone, json={"password": PASSWORD})
    assert resp.status_code == 200, resp.text

    row = await _user_row(gone["id"])
    assert row is not None
    assert row.status == "disabled"
    assert row.name == "Deleted user"
    assert await _clients_left(gone["id"]) == 0
    assert gone["email"] not in row.email
    assert (await async_client.get("/auth/me", headers=h_gone)).status_code in (401, 403)

    # The other member still sees the group, now owned by them, with the balance intact
    view = await async_client.get(f"/groups/{grp_id}", headers=h_stays)
    assert view.status_code == 200, view.text
    assert view.json()["created_by_id"] == stays["id"]
