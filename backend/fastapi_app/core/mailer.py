"""Outgoing email over SMTP. Without SMTP_HOST, development logs messages instead of sending."""

import logging
import smtplib
import ssl
from email.message import EmailMessage

from fastapi_app.core.config import settings

logger = logging.getLogger("fastapi_app.mailer")


def _send(to: str, subject: str, body: str) -> None:
    msg = EmailMessage()
    msg["From"] = settings.MAIL_FROM or settings.SMTP_USER
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    context = ssl.create_default_context()
    if settings.SMTP_PORT == 465:
        with smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, context=context, timeout=15) as s:
            if settings.SMTP_USER:
                s.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            s.send_message(msg)
    else:
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as s:
            s.starttls(context=context)
            if settings.SMTP_USER:
                s.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            s.send_message(msg)


def send_password_reset(email: str, token: str) -> None:
    """Delivers a reset code. Never raises: the caller answers the same whether or not it went."""
    if not settings.SMTP_HOST:
        if settings.is_production:
            logger.error("Password reset requested but SMTP_HOST is not set: no email was sent")
        else:
            logger.info("[dev mailer] Password reset code for %s: %s", email, token)
        return
    minutes = settings.PASSWORD_RESET_TTL_MINUTES
    body = (
        "Someone asked to reset the password of your DHAN account.\n\n"
        f"Your reset code: {token}\n\n"
        f"Enter it in the app within {minutes} minutes. If this wasn't you, ignore this email: "
        "your password stays the same.\n"
    )
    try:
        _send(email, "Your DHAN password reset code", body)
    except (OSError, smtplib.SMTPException):
        logger.exception("Sending the password reset email failed")
