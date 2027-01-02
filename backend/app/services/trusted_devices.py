import secrets
from datetime import datetime, timezone
from hashlib import sha256

from fastapi import Request, Response
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.user import TrustedDevice, User
from app.services.rate_limit import get_client_ip

COOKIE = "ob_trusted_device"


def cookie_hash(request: Request) -> str:
    return sha256(request.cookies.get(COOKIE, "").encode()).hexdigest()


def active_devices(user: User):
    return (TrustedDevice.user_id == user.id, TrustedDevice.revoked_at.is_(None),
            TrustedDevice.expires_at > datetime.now(timezone.utc))


async def remember_device(db: AsyncSession, user: User, request: Request, response: Response):
    ip = get_client_ip(request)
    if not ip:
        return
    await db.execute(update(TrustedDevice).where(
        *active_devices(user), TrustedDevice.token_hash == cookie_hash(request)
    ).values(revoked_at=datetime.now(timezone.utc)))
    token = secrets.token_urlsafe(32)
    db.add(TrustedDevice(user_id=user.id, trusted_ip=ip, token_hash=sha256(token.encode()).hexdigest(),
                         user_agent=request.headers.get("user-agent", "")[:255] or None))
    response.set_cookie(COOKIE, token, max_age=30 * 86400, path="/", httponly=True,
                        samesite="lax", secure=settings.cookie_secure or request.url.scheme == "https")


def describe_agent(agent: str | None) -> str:
    ua = agent or ""
    browser = next((name for key, name in (
        ("Edg", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("FxiOS/", "Firefox"),
        ("Chrome/", "Chrome"), ("CriOS/", "Chrome"), ("Safari/", "Safari")) if key in ua), "—")
    os = next((x for x in ("Android", "iPhone", "iPad", "Windows", "Mac OS", "Linux") if x in ua), "—")
    return f"{browser} · {os}"
