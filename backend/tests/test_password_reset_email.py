"""Password reset as a user meets it: the email goes out, its code works, and failures are told."""

import json
import logging
import re
import threading
import uuid
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import httpx
import pytest

from fastapi_app.core import mailer
from fastapi_app.core.config import Settings, settings

PW = "SecurePassword123!"
NEW_PW = "NewPassword123!"
KEY = "xkeysib-test-key"


class FakeBrevo:
    """Stands in for api.brevo.com and keeps what it was sent."""

    def __init__(self) -> None:
        self.status = 201
        self.answer: dict[str, str] = {"messageId": "<1@test>"}
        self.received: list[tuple[dict[str, str], dict[str, Any]]] = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                fake.received.append(({k.lower(): v for k, v in self.headers.items()}, body))
                answer = json.dumps(fake.answer).encode()
                self.send_response(fake.status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(answer)))
                self.end_headers()
                self.wfile.write(answer)

            def log_message(self, *args: Any) -> None:
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server.server_port}/v3/smtp/email"

    def code(self) -> str:
        found = re.search(r"reset code: (\S+)", self.received[-1][1]["textContent"])
        assert found
        return found[1]


@pytest.fixture
def brevo(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeBrevo]:
    fake = FakeBrevo()
    monkeypatch.setattr(mailer, "BREVO_URL", fake.url)
    monkeypatch.setattr(settings, "BREVO_API_KEY", KEY)
    monkeypatch.setattr(settings, "MAIL_FROM", "hello@dhan.test")
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    yield fake
    fake.server.shutdown()
    fake.server.server_close()


async def register(client: httpx.AsyncClient) -> str:
    email = f"reset_{uuid.uuid4().hex[:10]}@dhan.com"
    body = {"name": "Reset User", "email": email, "password": PW}
    assert (await client.post("/auth/register", json=body)).status_code == 201
    return email


async def ask(client: httpx.AsyncClient, email: str) -> httpx.Response:
    return await client.post("/auth/forgot-password", json={"email": email})


async def use(client: httpx.AsyncClient, code: str) -> httpx.Response:
    return await client.post("/auth/reset-password", json={"token": code, "new_password": NEW_PW})


async def login(client: httpx.AsyncClient, email: str, password: str) -> int:
    resp = await client.post("/auth/login", json={"email": email, "password": password})
    return resp.status_code


async def test_the_emailed_code_sets_a_new_password(
    async_client: httpx.AsyncClient, brevo: FakeBrevo
) -> None:
    email = await register(async_client)
    assert (await ask(async_client, email)).status_code == 202

    headers, message = brevo.received[0]
    assert headers["api-key"] == KEY
    assert message["sender"] == {"name": "DHAN", "email": "hello@dhan.test"}
    assert message["to"] == [{"email": email}]
    assert message["subject"]
    code = brevo.code()
    assert re.fullmatch(r"[2-9A-HJKMNP-Z]{12}", code)
    assert f">{code}<" in message["htmlContent"]

    # Typed by hand from the email: small letters, in groups
    typed = f" {code[:4]} {code[4:8]}-{code[8:]} ".lower()
    assert (await use(async_client, typed)).status_code == 200
    assert await login(async_client, email, PW) == 401
    assert await login(async_client, email, NEW_PW) == 200
    assert (await use(async_client, code)).status_code == 400  # works once


async def test_an_unknown_email_gets_the_same_answer_and_no_message(
    async_client: httpx.AsyncClient, brevo: FakeBrevo
) -> None:
    known = await ask(async_client, await register(async_client))
    unknown = await ask(async_client, "nobody_here@dhan.com")
    assert known.status_code == unknown.status_code == 202
    assert known.json() == unknown.json()
    assert len(brevo.received) == 1


async def test_it_says_so_when_the_mail_service_refuses(
    async_client: httpx.AsyncClient, brevo: FakeBrevo, caplog: pytest.LogCaptureFixture
) -> None:
    email = await register(async_client)
    brevo.status, brevo.answer = 401, {"code": "unauthorized", "message": "Key not found"}
    with caplog.at_level(logging.ERROR):
        resp = await ask(async_client, email)
    assert resp.status_code == 503
    assert resp.json()["detail"] == "We couldn't send the code. Please try again in a few minutes."
    # The log names the reason, and holds neither the key nor whose account it was
    assert "401" in caplog.text and "Key not found" in caplog.text
    assert KEY not in caplog.text and email not in caplog.text


async def test_it_says_so_when_the_mail_service_is_unreachable(
    async_client: httpx.AsyncClient, brevo: FakeBrevo, monkeypatch: pytest.MonkeyPatch
) -> None:
    email = await register(async_client)
    monkeypatch.setattr(mailer, "BREVO_URL", "http://127.0.0.1:9/nothing-listens-here")
    assert (await ask(async_client, email)).status_code == 503


@pytest.mark.parametrize("missing", ["BREVO_API_KEY", "MAIL_FROM"])
async def test_production_without_a_mail_service_does_not_pretend(
    async_client: httpx.AsyncClient,
    brevo: FakeBrevo,
    monkeypatch: pytest.MonkeyPatch,
    missing: str,
) -> None:
    monkeypatch.setattr(settings, missing, "")
    monkeypatch.setattr(settings, "SMTP_HOST", "")
    known = await ask(async_client, await register(async_client))
    unknown = await ask(async_client, "nobody_here@dhan.com")
    assert known.status_code == unknown.status_code == 503
    assert known.json() == unknown.json()  # still no way to tell which emails exist
    assert not brevo.received


async def test_a_reset_ends_the_pause_after_wrong_passwords(
    async_client: httpx.AsyncClient, brevo: FakeBrevo, monkeypatch: pytest.MonkeyPatch
) -> None:
    email = await register(async_client)
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    for _ in range(5):
        assert await login(async_client, email, "wrong-password") == 401
    assert await login(async_client, email, PW) == 429

    assert (await ask(async_client, email)).status_code == 202
    assert (await use(async_client, brevo.code())).status_code == 200
    assert await login(async_client, email, NEW_PW) == 200


async def test_asking_often_leaves_tries_to_enter_the_code(
    async_client: httpx.AsyncClient, brevo: FakeBrevo, monkeypatch: pytest.MonkeyPatch
) -> None:
    email = await register(async_client)
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    for _ in range(5):
        assert (await ask(async_client, email)).status_code == 202
    assert (await ask(async_client, email)).status_code == 429

    for _ in range(9):
        assert (await use(async_client, "WRONGCODE234")).status_code == 400
    assert (await use(async_client, brevo.code())).status_code == 200
    # Guessing is limited too
    assert (await use(async_client, "WRONGCODE234")).status_code == 429


def test_pasted_settings_lose_their_line_breaks() -> None:
    pasted = Settings(BREVO_API_KEY=f" {KEY}\n", MAIL_FROM="hello@dhan.test ")
    assert (pasted.BREVO_API_KEY, pasted.MAIL_FROM) == (KEY, "hello@dhan.test")
