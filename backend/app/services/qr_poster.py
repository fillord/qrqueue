"""Durable signed poster links, independent of short-lived TV tokens."""
from uuid import UUID

import jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.organization import Organization
from app.models.queue import Queue
from app.plans import get_effective_entitlements
from app.services.qr_tokens import QRTokenError

PREFIX = "poster."


def poster_token(org_id: UUID, queue_id: UUID | None = None) -> str:
    claims = {"poster_org": org_id.hex, "service": queue_id.hex if queue_id else None}
    return PREFIX + jwt.encode(claims, settings.qr_token_secret, algorithm="HS256")


async def active_services(db: AsyncSession, org_id: UUID, queue_id: UUID | None = None):
    query = select(Queue).where(Queue.organization_id == org_id, Queue.is_active.is_(True),
                                Queue.deleted_at.is_(None)).order_by(Queue.name, Queue.id)
    if queue_id:
        query = query.where(Queue.id == queue_id)
    return list(await db.scalars(query))


async def resolve_poster(db: AsyncSession, token: str):
    try:
        claims = jwt.decode(token.removeprefix(PREFIX), settings.qr_token_secret, algorithms=["HS256"])
        org_id = UUID(claims["poster_org"])
        service = UUID(claims["service"]) if claims["service"] is not None else None
    except (jwt.InvalidTokenError, KeyError, ValueError, AttributeError, TypeError) as exc:
        raise QRTokenError("token_invalid") from exc
    org = await db.get(Organization, org_id)
    if not org or org.deleted_at or not org.is_active or not get_effective_entitlements(org).qr_poster:
        raise QRTokenError("queue_unavailable")
    queues = await active_services(db, org_id, service)
    if not queues:
        raise QRTokenError("queue_unavailable")
    return org, queues
