import asyncio
import logging
import uuid
from redis.exceptions import RedisError
from app.models.audit_log import AuditLog
from app.services.rate_limit import client_ip
from datetime import datetime, timezone
from io import BytesIO

import jwt
from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from PIL import Image, ImageOps, UnidentifiedImageError
from redis.asyncio import Redis
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_user, organization_is_active
from app.config import settings
from app.db import get_db
from app.models.enums import AuditActorType, UserRole
from app.models.organization import Organization
from app.models.user import TrustedDevice, User
from app.models.user_profile_photo import UserProfilePhoto
from app.redis import get_redis
from app.schemas.auth import (
    LoginRequest, LoginResponse, ProfileAssistantUpdate, ProfileEmailUpdate, ProfileNameUpdate,
    ProfilePasswordUpdate, TotpRequest, TotpSetupOut, UserOut,
)
from app.security import (
    TOTP_PENDING_MINUTES,
    TOTP_PERIOD_SECONDS,
    create_access_token,
    create_totp_pending_token,
    decode_access_token,
    generate_totp_secret,
    hash_password,
    totp_provisioning_uri,
    verify_password,
    verify_totp,
)
from app.services.audit import log_action
from app.services.rate_limit import enforce_rate_limit, get_client_ip
from app.services.trusted_devices import active_devices, cookie_hash, remember_device, describe_agent

router = APIRouter(prefix="/auth", tags=["auth"])

TOTP_PENDING_COOKIE = "totp_pending"
MAX_PROFILE_PHOTO_BYTES = 2 * 1024 * 1024


def _cookie_kwargs() -> dict:
    return {"httponly": True, "samesite": "lax", "secure": settings.cookie_secure}


def _set_session_cookie(response: Response, user: User) -> None:
    response.set_cookie(
        key=settings.jwt_cookie_name,
        value=create_access_token(user.id, user.role.value, user.auth_version),
        max_age=settings.jwt_expire_minutes * 60,
        **_cookie_kwargs(),
    )
    response.delete_cookie(key=TOTP_PENDING_COOKIE)


async def _record_login(db: AsyncSession, request: Request, user: User, counter: int | None = None) -> None:
    user.last_login_at = datetime.now(timezone.utc)
    await log_action(
        db,
        actor_type=AuditActorType.user,
        actor_id=user.id,
        action="user.login",
        payload={"totp_counter": counter} if counter is not None else {},
        entity_type="user",
        entity_id=user.id,
        organization_id=user.organization_id,
        ip=get_client_ip(request),
    )
    await db.commit()


@router.post("/login", response_model=LoginResponse, response_model_exclude_unset=True)
async def login(
    payload: LoginRequest,
    response: Response,
    request: Request,
    db: AsyncSession = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> LoginResponse:
    email = payload.email.lower()
    ip = client_ip(request)
    await enforce_rate_limit(redis, scope="login-ip", key=ip, limit=60, window_seconds=300)
    await enforce_rate_limit(redis, scope="login", key=f"{ip}|{email.strip().casefold()}",
                             limit=settings.rate_limit_login_per_5_minutes, window_seconds=300)

    result = await db.execute(select(User).where(User.email == email))
    user = result.scalar_one_or_none()

    if (user is None or not user.is_active or user.deleted_at is not None
            or not verify_password(payload.password, user.password_hash)):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    if not await organization_is_active(db, user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail={"code": "organization_inactive"}
        )

    verified_hash = user.password_hash
    # Serialize trust decisions with password resets and device revocations.
    await db.refresh(user, with_for_update=True)
    if not user.is_active or user.deleted_at or user.password_hash != verified_hash:
        raise HTTPException(401, "Invalid credentials")
    reason = None
    setup: TotpSetupOut | None = None
    if user.totp_secret is not None:
        device = await db.scalar(select(TrustedDevice).where(
            *active_devices(user), TrustedDevice.token_hash == cookie_hash(request)))
        if device and device.trusted_ip == get_client_ip(request):
            device.last_used_at = datetime.now(timezone.utc)
            await _record_login(db, request, user)
            _set_session_cookie(response, user)
            return LoginResponse(totp_required=False, totp_setup=None)
        reason = "new_ip" if device else "new_device"
        pending = create_totp_pending_token(user.id, auth_version=user.auth_version)
    elif user.role.value in settings.totp_required_role_set:
        secret = generate_totp_secret()
        setup = TotpSetupOut(secret=secret, otpauth_uri=totp_provisioning_uri(secret, user.email))
        pending = create_totp_pending_token(user.id, setup_secret=secret, auth_version=user.auth_version)
    else:
        await _record_login(db, request, user)
        _set_session_cookie(response, user)
        return LoginResponse(totp_required=False, totp_setup=None)

    response.set_cookie(
        key=TOTP_PENDING_COOKIE,
        value=pending,
        max_age=TOTP_PENDING_MINUTES * 60,
        **_cookie_kwargs(),
    )
    return LoginResponse(totp_required=True, totp_setup=setup, reason=reason)


@router.post("/totp", response_model=LoginResponse)
async def totp_step(
    payload: TotpRequest,
    response: Response,
    request: Request,
    db: AsyncSession = Depends(get_db),
    redis: Redis = Depends(get_redis),
    totp_pending: str | None = Cookie(default=None, alias=TOTP_PENDING_COOKIE),
) -> LoginResponse:
    """Second login step: verifies the authenticator code against the enrolled
    secret, or — during enrollment — against the secret carried by the pending
    token, persisting it on success. Each code is accepted once."""
    expired = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={"code": "totp_expired"})
    ip = client_ip(request)
    await enforce_rate_limit(redis, scope="totp-ip", key=ip, limit=40, window_seconds=300)
    if totp_pending is None:
        raise expired
    try:
        claims = decode_access_token(totp_pending)
    except jwt.PyJWTError:
        raise expired
    if claims.get("purpose") != "totp" or not claims.get("sub"):
        raise expired

    user = await db.get(User, uuid.UUID(claims["sub"]), with_for_update=True, populate_existing=True)
    if (user is None or not user.is_active or user.deleted_at is not None
            or claims.get("auth_version", 0) != user.auth_version
            or not await organization_is_active(db, user)):
        raise expired

    await enforce_rate_limit(
        redis, scope="totp", key=f"{ip}|{user.id}", limit=6, window_seconds=300
    )

    setup_secret = claims.get("setup_secret")
    secret = user.totp_secret or setup_secret
    if secret is None:
        raise expired

    counter = verify_totp(secret, payload.code)
    if counter is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={"code": "invalid_totp"})
    # A code is single-use: the same 30-second window cannot be replayed.
    # The user row is locked above. Check committed uses even after Redis recovers.
    used = await db.scalar(select(AuditLog.id).where(
        AuditLog.actor_id == user.id, AuditLog.action == "user.login",
        AuditLog.payload["totp_counter"].as_integer() == counter,
    ).limit(1))
    try:
        async with asyncio.timeout(1):
            fresh = await redis.set(f"totp:used:{user.id}:{counter}", "1", ex=TOTP_PERIOD_SECONDS * 4, nx=True)
    except (RedisError, OSError, TimeoutError):
        logging.getLogger(__name__).warning("Redis unavailable; using transactional TOTP replay check")
        fresh = True
    if used is not None or not fresh:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={"code": "invalid_totp"})

    if user.totp_secret is None:
        user.totp_secret = secret
        await log_action(
            db,
            actor_type=AuditActorType.user,
            actor_id=user.id,
            action="user.totp_enabled",
            entity_type="user",
            entity_id=user.id,
            organization_id=user.organization_id,
        )

    await db.flush()
    await remember_device(db, user, request, response)
    await _record_login(db, request, user, counter)
    _set_session_cookie(response, user)
    return LoginResponse(totp_required=False, totp_setup=None)


@router.post("/logout")
async def logout(response: Response) -> dict:
    response.delete_cookie(key=settings.jwt_cookie_name)
    response.delete_cookie(key=TOTP_PENDING_COOKIE)
    return {"ok": True}


async def _profile(db: AsyncSession, user: User) -> UserOut:
    profile = UserOut.model_validate(user)
    if user.organization_id:
        org = await db.get(Organization, user.organization_id)
        if org is not None:
            brand = org.public_brand
            profile.brand_color = brand["brand_color"]
            profile.logo_url = brand["logo_url"]
            profile.hr_enabled = org.hr_enabled
    return profile


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)) -> UserOut:
    return await _profile(db, user)


@router.patch("/me/assistant", response_model=UserOut)
async def update_my_assistant(
    payload: ProfileAssistantUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(current_user),
) -> UserOut:
    changed = (
        user.assistant_enabled != payload.assistant_enabled
        or user.assistant_ai_enabled != payload.assistant_ai_enabled
    )
    if changed:
        user.assistant_enabled = payload.assistant_enabled
        user.assistant_ai_enabled = payload.assistant_ai_enabled
        await log_action(
            db,
            actor_type=AuditActorType.user,
            actor_id=user.id,
            action="user.profile_updated",
            entity_type="user",
            entity_id=user.id,
            organization_id=user.organization_id,
            payload={
                "assistant_enabled": payload.assistant_enabled,
                "assistant_ai_enabled": payload.assistant_ai_enabled,
            },
        )
        await db.commit()
    return await _profile(db, user)


@router.patch("/me/name", response_model=UserOut)
async def update_my_name(
    payload: ProfileNameUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(current_user),
) -> UserOut:
    name = payload.full_name.strip()
    if len(name) < 2:
        raise HTTPException(status_code=422, detail={"code": "invalid_profile_name"})
    if name != user.full_name:
        user.full_name = name
        await log_action(db, actor_type=AuditActorType.user, actor_id=user.id,
                         action="user.profile_updated", entity_type="user", entity_id=user.id,
                         organization_id=user.organization_id, payload={"full_name": name})
        await db.commit()
    return await _profile(db, user)


@router.post("/me/password", response_model=UserOut)
async def update_my_password(
    payload: ProfilePasswordUpdate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    redis: Redis = Depends(get_redis),
    user: User = Depends(current_user),
) -> UserOut:
    await enforce_rate_limit(redis, scope="profile-password", key=str(user.id), limit=5)
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail={"code": "invalid_current_password"})
    if payload.current_password == payload.new_password:
        raise HTTPException(status_code=400, detail={"code": "password_unchanged"})
    user.password_hash = hash_password(payload.new_password)
    user.auth_version += 1  # Revoke other sessions; renew this one below.
    await log_action(db, actor_type=AuditActorType.user, actor_id=user.id,
                     action="user.password_changed", entity_type="user", entity_id=user.id,
                     organization_id=user.organization_id)
    await db.commit()
    _set_session_cookie(response, user)
    return await _profile(db, user)


@router.patch("/me/email", response_model=UserOut)
async def update_my_email(
    payload: ProfileEmailUpdate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    redis: Redis = Depends(get_redis),
    user: User = Depends(current_user),
) -> UserOut:
    if user.role != UserRole.superadmin:
        raise HTTPException(status_code=403, detail={"code": "email_managed_by_admin"})
    await enforce_rate_limit(redis, scope="profile-email", key=str(user.id), limit=5)
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail={"code": "invalid_current_password"})
    email = str(payload.email).strip().lower()
    if email == user.email.lower():
        return await _profile(db, user)
    existing = await db.scalar(select(User.id).where(User.email == email, User.id != user.id))
    if existing is not None:
        raise HTTPException(status_code=409, detail={"code": "email_in_use"})
    user.email = email
    user.auth_version += 1
    await log_action(db, actor_type=AuditActorType.user, actor_id=user.id,
                     action="user.email_changed", entity_type="user", entity_id=user.id,
                     organization_id=None, payload={"email": email})
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail={"code": "email_in_use"}) from None
    _set_session_cookie(response, user)
    return await _profile(db, user)


@router.get("/me/photo")
async def get_my_photo(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(current_user),
) -> Response:
    photo = await db.get(UserProfilePhoto, user.id)
    if photo is None:
        raise HTTPException(status_code=404, detail="Not found")
    return Response(content=photo.image_data, media_type="image/jpeg",
                    headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.put("/me/photo", response_model=UserOut)
async def update_my_photo(
    request: Request,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(current_user),
) -> UserOut:
    content_type = request.headers.get("content-type", "").split(";")[0].lower()
    if content_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(status_code=415, detail={"code": "invalid_photo_type"})
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_PROFILE_PHOTO_BYTES:
            raise HTTPException(status_code=413, detail={"code": "photo_too_large"})
    try:
        with Image.open(BytesIO(data)) as source:
            if source.width * source.height > 16_000_000:
                raise ValueError("Image dimensions exceed the limit")
            image = ImageOps.exif_transpose(source)
            image.thumbnail((512, 512))
            if image.mode in {"RGBA", "LA", "P"}:
                image = image.convert("RGBA")
                background = Image.new("RGB", image.size, "white")
                background.paste(image, mask=image.getchannel("A"))
                image = background
            else:
                image = image.convert("RGB")
            output = BytesIO()
            image.save(output, format="JPEG", quality=85, optimize=True)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(status_code=422, detail={"code": "invalid_photo"}) from None
    photo = await db.get(UserProfilePhoto, user.id)
    if photo is None:
        db.add(UserProfilePhoto(user_id=user.id, image_data=output.getvalue()))
    else:
        photo.image_data = output.getvalue()
    user.has_photo = True
    user.photo_revision += 1
    await log_action(db, actor_type=AuditActorType.user, actor_id=user.id,
                     action="user.photo_updated", entity_type="user", entity_id=user.id,
                     organization_id=user.organization_id)
    await db.commit()
    return await _profile(db, user)


@router.delete("/me/photo", response_model=UserOut)
async def delete_my_photo(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(current_user),
) -> UserOut:
    photo = await db.get(UserProfilePhoto, user.id)
    if photo is not None:
        await db.delete(photo)
        user.has_photo = False
        user.photo_revision += 1
        await log_action(db, actor_type=AuditActorType.user, actor_id=user.id,
                         action="user.photo_removed", entity_type="user", entity_id=user.id,
                         organization_id=user.organization_id)
        await db.commit()
    return await _profile(db, user)


@router.get("/trusted-devices")
async def devices(request: Request, db: AsyncSession = Depends(get_db), user: User = Depends(current_user)):
    rows = await db.scalars(select(TrustedDevice).where(*active_devices(user))
                            .order_by(TrustedDevice.last_used_at.desc()))
    return [{"id": row.id, "trusted_ip": row.trusted_ip, "browser": describe_agent(row.user_agent),
             "last_used_at": row.last_used_at, "is_current": row.token_hash == cookie_hash(request)}
            for row in rows]


@router.delete("/trusted-devices")
@router.delete("/trusted-devices/{device_id}")
async def revoke_devices(device_id: uuid.UUID | None = None, db: AsyncSession = Depends(get_db),
                         user: User = Depends(current_user)):
    stmt = update(TrustedDevice).where(*active_devices(user))
    if device_id is not None:
        stmt = stmt.where(TrustedDevice.id == device_id)
    await db.execute(stmt.values(revoked_at=datetime.now(timezone.utc)))
    await db.commit()
    return {"ok": True}
