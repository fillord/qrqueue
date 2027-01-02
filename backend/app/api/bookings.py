from datetime import date as Date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_organization, current_admin, current_client, current_organization_id
from app.clock import local_date, utcnow
from pydantic import StrictBool
from app.db import get_db
from app.models.booking import Booking
from app.models.client import Client
from app.models.organization import Organization
from app.models.queue import Queue
from app.models.user import User
from app.plans import require_feature
from app.redis import get_redis
from app.services.bookings import bounds, card, change, reserve, service, slots
from app.services.rate_limit import client_ip, enforce_rate_limit

router = APIRouter(tags=["bookings"])
DB = Annotated[AsyncSession, Depends(get_db)]
Cache = Annotated[Redis, Depends(get_redis)]
PUBLIC = "/public/orgs/{org_slug}/booking"


class Reservation(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    queue_id: UUID
    slot_start: AwareDatetime
    consent_accepted: StrictBool
    visitor_name: str = Field(min_length=1, max_length=120)
    visitor_phone: str | None = Field(None, max_length=32)
    note: str | None = Field(None, max_length=240)


class Options(BaseModel):
    booking_enabled: bool
    booking_slot_minutes: Literal[10, 15, 20, 30, 60]
    booking_max_per_slot: int = Field(ge=1, le=100)
    booking_horizon_days: int = Field(ge=1, le=365)


async def enabled(db, org_id):
    org = await active_organization(db, org_id)
    require_feature(org, "online_booking")
    return org


async def public_org(org_slug: str, db: DB):
    org_id = await db.scalar(select(Organization.id).where(Organization.slug == org_slug))
    if org_id is None:
        raise HTTPException(404, {"code": "booking_not_found"})
    return await enabled(db, org_id)


async def staff_org(db: DB, organization_id: UUID = Depends(current_organization_id)):
    return await enabled(db, organization_id)


async def by_id(booking_id: UUID, db: DB):
    org_id = await db.scalar(select(Booking.organization_id).where(Booking.id == booking_id))
    if org_id is None:
        raise HTTPException(404, {"code": "booking_not_found"})
    return await enabled(db, org_id)


def credential(token: str | None = None, x_booking_token: str | None = Header(None)):
    return x_booking_token or token


@router.get(PUBLIC)
async def catalog(db: DB, org: Organization = Depends(public_org)):
    queues = await db.scalars(select(Queue).where(
        Queue.organization_id == org.id, Queue.deleted_at.is_(None), Queue.is_active, Queue.booking_enabled
    ).order_by(Queue.name))
    return dict(organization_name=org.name, timezone=org.timezone, today=local_date(org.timezone),
                **org.public_brand, queues=[dict(id=q.id, name=q.name, horizon=q.booking_horizon_days,
                                                 minutes=q.booking_slot_minutes) for q in queues])


@router.get(PUBLIC + "/slots")
async def available(db: DB, queue_id: UUID, date: Date, org: Organization = Depends(public_org)):
    q = await service(db, org, queue_id)
    return await slots(db, org, q, date, utcnow())


@router.post(PUBLIC, status_code=201)
async def create(payload: Reservation, request: Request, db: DB, redis: Cache, org: Organization = Depends(public_org)):
    if not payload.consent_accepted:
        raise HTTPException(422, {"code": "consent_required"})
    await enforce_rate_limit(redis, scope="book", key=client_ip(request), limit=10, window_seconds=600)
    if payload.visitor_phone:
        digits = "".join(str(int(c)) for c in payload.visitor_phone if c.isdecimal())
        if not digits:
            raise HTTPException(422, {"code": "invalid_phone"})
        if len(digits) == 10:
            digits = "7" + digits
        elif len(digits) == 11 and digits.startswith("8"):
            digits = "7" + digits[1:]
        await enforce_rate_limit(redis, scope="book-phone", key=digits, limit=5, window_seconds=600)
    b, q, token = await reserve(db, org, payload)
    return {**card(org, q, b, utcnow()), "token": token, "management_url": f"/book/b/{b.id}#token={token}"}


@router.get("/public/bookings/{booking_id}")
async def detail(booking_id: UUID, db: DB, redis: Cache, org: Organization = Depends(by_id),
                 token: str = Depends(credential)):
    return await change(db, redis, org, booking_id, None, token=token)


@router.post("/public/bookings/{booking_id}/check-in")
async def arrive(booking_id: UUID, db: DB, redis: Cache, org: Organization = Depends(by_id),
                 token: str = Depends(credential), client: Client = Depends(current_client)):
    return await change(db, redis, org, booking_id, "check-in", client=client, token=token)


@router.post("/public/bookings/{booking_id}/cancel")
async def cancel(booking_id: UUID, db: DB, redis: Cache, org: Organization = Depends(by_id),
                 token: str = Depends(credential)):
    return await change(db, redis, org, booking_id, "cancel", token=token)


@router.get("/admin/bookings/settings")
async def settings_list(db: DB, org: Organization = Depends(staff_org)):
    queues = await db.scalars(select(Queue).where(Queue.organization_id == org.id,
                                                   Queue.deleted_at.is_(None)).order_by(Queue.name))
    return [dict(id=q.id, name=q.name, **Options.model_validate(q, from_attributes=True).model_dump()) for q in queues]


@router.patch("/admin/bookings/settings/{queue_id}")
async def configure(queue_id: UUID, payload: Options, db: DB, org: Organization = Depends(staff_org)):
    q = await service(db, org, queue_id, lock=True, settings=True)
    for name, value in payload.model_dump().items():
        setattr(q, name, value)
    await db.commit()
    return payload


@router.get("/admin/bookings")
async def appointments(db: DB, date: Date | None = None, queue_id: UUID | None = None,
                       org: Organization = Depends(staff_org)):
    day = date or local_date(org.timezone)
    start, end = bounds(org, day)
    stmt = select(Booking, Queue).join(Queue, Booking.queue_id == Queue.id).where(
        Booking.organization_id == org.id, Queue.organization_id == org.id,
        Booking.slot_start >= start, Booking.slot_start < end)
    if queue_id:
        stmt = stmt.where(Booking.queue_id == queue_id)
    rows = await db.execute(stmt.order_by(Booking.slot_start, Booking.created_at))
    now = utcnow()
    items = [card(org, q, b, now, staff=True) for b, q in rows]
    queues = await db.scalars(select(Queue).where(Queue.organization_id == org.id, Queue.deleted_at.is_(None)))
    result = dict(date=day, slug=org.slug, items=items, queues=[dict(id=q.id, name=q.name) for q in queues])
    await db.commit()
    return result


@router.post("/admin/bookings/{booking_id}/check-in")
async def admit(booking_id: UUID, db: DB, redis: Cache, org: Organization = Depends(staff_org),
                user: User = Depends(current_admin)):
    return await change(db, redis, org, booking_id, "check-in", actor=user)


@router.post("/admin/bookings/{booking_id}/cancel")
async def revoke(booking_id: UUID, db: DB, redis: Cache, org: Organization = Depends(staff_org),
                 user: User = Depends(current_admin)):
    return await change(db, redis, org, booking_id, "cancel", actor=user)
