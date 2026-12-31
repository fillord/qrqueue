import logging
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from sqlalchemy import func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_admin, require_role
from app.clock import utcnow
from app.db import async_session_factory, get_db
from app.models.announcement import Announcement, AnnouncementRead
from app.models.enums import UserRole
from app.models.organization import Organization
from app.models.user import User
from app.services import telegram

logger = logging.getLogger(__name__)
router = APIRouter(tags=["announcements"])
sa = require_role(UserRole.superadmin.value)


async def admin(actor: User = Depends(current_admin)):
    if actor.role != UserRole.org_admin or not actor.organization_id:
        raise HTTPException(403, "Not enough permissions")
    return actor


class Publication(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=160)
    body: str = Field(min_length=1, max_length=3000)
    severity: Literal["info", "warning", "critical"] = "info"
    target_organization_id: UUID | None = None
    expires_at: AwareDatetime | None = None
    send_telegram: bool = False


class Activation(BaseModel):
    is_active: bool


def available():
    return (Announcement.is_active, or_(Announcement.expires_at.is_(None), Announcement.expires_at > utcnow()))


def visible(user):
    return (*available(), or_(Announcement.target_organization_id.is_(None),
                              Announcement.target_organization_id == user.organization_id))


async def deliver(notice_id: UUID):
    try:
        async with async_session_factory() as db:
            item = await db.scalar(select(Announcement).where(Announcement.id == notice_id, *available()))
            if not item:
                return
            chats = select(Organization.digest_chat_id).distinct().where(
                Organization.deleted_at.is_(None), Organization.is_active, Organization.digest_chat_id.is_not(None))
            if item.target_organization_id:
                chats = chats.where(Organization.id == item.target_organization_id)
            recipients = (await db.scalars(chats)).all()
        sent = 0
        for chat in recipients:
            if item.expires_at and item.expires_at <= utcnow():
                break
            try:
                if await telegram.send_message(int(chat), f"{item.title}\n\n{item.body}"):
                    sent += 1
            except Exception:
                logger.warning("Announcement delivery failed")
        async with async_session_factory.begin() as db:
            await db.execute(update(Announcement).where(Announcement.id == notice_id).values(telegram_sent_count=sent))
    except Exception:
        logger.error("Could not process announcement delivery")


@router.post("/sa/announcements", status_code=201)
async def publish(payload: Publication, tasks: BackgroundTasks, actor: User = Depends(sa),
                  db: AsyncSession = Depends(get_db)):
    if payload.target_organization_id:
        org = await db.get(Organization, payload.target_organization_id)
        if not org or org.deleted_at:
            raise HTTPException(404, "Not found")
    item = Announcement(**payload.model_dump(), created_by_user_id=actor.id)
    db.add(item)
    await db.commit()
    if item.send_telegram:
        tasks.add_task(deliver, item.id)
    return item


@router.get("/sa/announcements")
async def history(actor: User = Depends(sa), db: AsyncSession = Depends(get_db)):
    count = select(func.count()).where(AnnouncementRead.announcement_id == Announcement.id).scalar_subquery()
    rows = await db.execute(select(Announcement, Organization.name, count).outerjoin(
        Organization, Announcement.target_organization_id == Organization.id).order_by(Announcement.created_at.desc()))
    return [dict(vars(item), target_organization_name=name, read_count=reads) for item, name, reads in rows]


@router.patch("/sa/announcements/{notice_id}")
async def activate(notice_id: UUID, payload: Activation, actor: User = Depends(sa), db: AsyncSession = Depends(get_db)):
    item = await db.get(Announcement, notice_id)
    if not item:
        raise HTTPException(404, "Not found")
    item.is_active = payload.is_active
    await db.commit()
    return item


@router.delete("/sa/announcements/{notice_id}", status_code=204)
async def remove(notice_id: UUID, actor: User = Depends(sa), db: AsyncSession = Depends(get_db)):
    item = await db.get(Announcement, notice_id)
    if not item:
        raise HTTPException(404, "Not found")
    await db.delete(item)
    await db.commit()


@router.get("/admin/announcements")
async def inbox(actor: User = Depends(admin), db: AsyncSession = Depends(get_db)):
    read = select(AnnouncementRead).where(AnnouncementRead.announcement_id == Announcement.id,
                                          AnnouncementRead.user_id == actor.id).exists()
    rows = await db.execute(select(Announcement.id, Announcement.title, Announcement.body, Announcement.severity,
                                   Announcement.created_at, Announcement.expires_at, read.label("is_read"))
                            .where(*visible(actor)).order_by(Announcement.created_at.desc()))
    return rows.mappings().all()


@router.post("/admin/announcements/{notice_id}/read", status_code=204)
async def mark_read(notice_id: UUID, actor: User = Depends(admin), db: AsyncSession = Depends(get_db)):
    if not await db.scalar(select(Announcement.id).where(Announcement.id == notice_id, *visible(actor)).with_for_update()):
        raise HTTPException(404, "Not found")
    await db.execute(insert(AnnouncementRead).values(announcement_id=notice_id, user_id=actor.id).on_conflict_do_nothing())
    await db.commit()
