"""Outgoing email: Brevo's web API, or an SMTP server.

Render's free plan blocks the SMTP ports, so production there needs Brevo. With neither set,
development logs messages instead of sending them and production reports that it can't send.
"""

import http.client
import json
import logging
import smtplib
import ssl
import urllib.error
import urllib.request
from email.message import EmailMessage

from fastapi_app.core.config import settings

logger = logging.getLogger("fastapi_app.mailer")

BREVO_URL = "https://api.brevo.com/v3/smtp/email"
SENDER_NAME = "DHAN"
TIMEOUT_SECONDS = 15


class MailError(Exception):
    """The mail service didn't take the message."""


def _uses_brevo() -> bool:
    return bool(settings.BREVO_API_KEY and settings.MAIL_FROM)


def mail_available() -> bool:
    """Whether messages have somewhere to go (in development, the log)."""
    return _uses_brevo() or bool(settings.SMTP_HOST) or not settings.is_production


def _send_brevo(to: str, subject: str, text: str, html: str) -> None:
    message = {
        "sender": {"name": SENDER_NAME, "email": settings.MAIL_FROM},
        "to": [{"email": to}],
        "subject": subject,
        "textContent": text,
        "htmlContent": html,
    }
    request = urllib.request.Request(
        BREVO_URL,
        data=json.dumps(message).encode("utf-8"),
        headers={
            "api-key": settings.BREVO_API_KEY,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS):
            pass
    except urllib.error.HTTPError as exc:
        # The answer says what to fix: the key, the sender, or an account not activated yet
        reason = exc.read(500).decode("utf-8", "replace")
        raise MailError(f"Brevo answered {exc.code}: {reason}") from exc


def _send_smtp(to: str, subject: str, text: str, html: str) -> None:
    msg = EmailMessage()
    msg["From"] = settings.MAIL_FROM or settings.SMTP_USER
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")
    context = ssl.create_default_context()
    if settings.SMTP_PORT == 465:
        with smtplib.SMTP_SSL(
            settings.SMTP_HOST, settings.SMTP_PORT, context=context, timeout=TIMEOUT_SECONDS
        ) as s:
            if settings.SMTP_USER:
                s.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            s.send_message(msg)
    else:
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=TIMEOUT_SECONDS) as s:
            s.starttls(context=context)
            if settings.SMTP_USER:
                s.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            s.send_message(msg)


def send_password_reset(email: str, code: str) -> None:
    """Delivers a reset code. Raises MailError if the mail service doesn't take it."""
    if not _uses_brevo() and not settings.SMTP_HOST:
        if settings.is_production:
            raise MailError("no mail service is set (BREVO_API_KEY and MAIL_FROM)")
        logger.info("[dev mailer] Password reset code for %s: %s", email, code)
        return
    minutes = settings.PASSWORD_RESET_TTL_MINUTES
    asked = "Someone asked to reset the password of your DHAN account."
    use = f"Enter it in the app within {minutes} minutes."
    ignore = "If this wasn't you, ignore this email: your password stays the same."
    text = f"{asked}\n\nYour reset code: {code}\n\n{use} {ignore}\n"
    # The code stands alone, so one double-tap on a phone selects all of it
    html = (
        f"<p>{asked}</p><p>Your reset code:</p>"
        f'<p style="font:bold 24px monospace">{code}</p>'
        f"<p>{use}</p><p>{ignore}</p>"
    )
    send = _send_brevo if _uses_brevo() else _send_smtp
    try:
        send(email, "Your DHAN password reset code", text, html)
    except (OSError, http.client.HTTPException, smtplib.SMTPException) as exc:
        raise MailError(f"the mail service could not be reached: {exc}") from exc
