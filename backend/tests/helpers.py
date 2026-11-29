"""Helpers shared by test suites."""

import httpx


async def remove_starter_cash(client: httpx.AsyncClient, headers: dict) -> None:
    """Delete the Cash wallet every sign-up starts with, for suites that need exact account sets."""
    resp = await client.get("/accounts", headers=headers)
    assert resp.status_code == 200, resp.text
    for account in resp.json():
        if account["name"] == "Cash":
            deleted = await client.delete(f"/accounts/{account['id']}?hard=true", headers=headers)
            assert deleted.status_code in (200, 204), deleted.text
