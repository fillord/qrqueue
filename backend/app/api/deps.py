import uuid

import jwt
from fastapi import Request, Cookie, Depends, HTTPException, Query, Response, status
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import utcnow
from app.config import settings
from app.db import get_db
from app.models.cabinet import Cabinet, CabinetOperator
from app.models.client import Client
from app.models.enums import UserRole
from app.models.organization import Organization
from app.plans import get_effective_entitlements
from app.models.user import User
from app.redis import get_redis
from app.security import decode_access_token
from app.services.errors import ServiceError

CLIENT_COOKIE_NAME = "qc"
CLIENT_COOKIE_MAX_AGE = 60 * 60 * 24 * 365


async def organization_is_active(db: AsyncSession, user: User) -> bool:
    """Deactivating an organization revokes its staff's access (superadmin has none)."""
    if user.organization_id is None:
        return True
    organization = await db.get(Organization, user.organization_id)
    return organization is not None and organization.is_active and organization.deleted_at is None


async def resolve_session_user(db: AsyncSession, access_token: str | None) -> User | None:
    """Shared by the REST cookie dependency and the WebSocket handshake:
    a valid session token for an active user of an active organization.
    Pending-2FA tokens are never a session, even though they are signed alike."""
    if not access_token:
        return None
    try:
        payload = decode_access_token(access_token)
    except jwt.PyJWTError:
        return None
    if payload.get("purpose") is not None:
        return None
    user_id = payload.get("sub")
    if user_id is None:
        return None
    try:
        user = await db.get(User, uuid.UUID(user_id))
    except ValueError:
        return None
    if (user is None or not user.is_active or user.deleted_at is not None
            or payload.get("auth_version", 0) != user.auth_version
            or not await organization_is_active(db, user)):
        return None
    return user


async def current_user(
    access_token: str | None = Cookie(default=None, alias=settings.jwt_cookie_name),
    db: AsyncSession = Depends(get_db),
) -> User:
    user = await resolve_session_user(db, access_token)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    return user


def require_role(*roles: str):
    async def dependency(user: User = Depends(current_user)) -> User:
        if user.role.value not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN, detail="Not enough permissions"
            )
        return user

    return dependency


async def current_admin(request: Request, user: User = Depends(current_user)) -> User:
    from app.permissions import admin_api_modules, full_admin, has_module
    # Registrars may admit a named booking, never list, cancel or configure bookings.
    if (user.role == UserRole.registrar and request.method == "POST"
            and request.scope["path"] == f"/api/admin/bookings/{request.path_params.get('booking_id')}/check-in"):
        return user
    if user.role not in (UserRole.org_admin, UserRole.superadmin):
        raise HTTPException(status_code=403, detail="Not enough permissions")
    if user.role == UserRole.superadmin:
        return user
    # FastAPI's lazy included routers keep an unprefixed route.path. The ASGI
    # path is decoded, excludes query parameters and includes the /api mount.
    modules = admin_api_modules(request.scope["path"], request.method)
    allowed = full_admin(user) if modules is None else any(has_module(user, item) for item in modules)
    if not allowed:
        raise HTTPException(status_code=403, detail={"code": "module_access_denied"})
    return user


async def current_organization_id(
    user: User = Depends(current_admin),
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID | None = Query(default=None),
) -> uuid.UUID:
    """Resolves which organization an /api/admin/* request is scoped to.

    org_admin is always scoped to their own organization. superadmin must pass
    ?organization_id= explicitly, per ARCHITECTURE.md section 6.
    """
    if user.role == UserRole.superadmin:
        if organization_id is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="organization_id query parameter is required",
            )
        org = await db.get(Organization, organization_id)
        if org is None or org.deleted_at is not None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
        return organization_id
    return user.organization_id


async def active_organization(db: AsyncSession, organization_id: uuid.UUID) -> Organization:
    org = await db.get(Organization, organization_id)
    if org is None or org.deleted_at is not None or not org.is_active:
        raise ServiceError("organization_unavailable", 404)
    return org


async def active_hr_organization(db: AsyncSession, organization_id: uuid.UUID) -> Organization:
    org = await active_organization(db, organization_id)
    if not get_effective_entitlements(org).hr_enabled:
        raise ServiceError("hr_disabled", 403, message="HR module is disabled for this organization")
    return org


async def current_hr_organization_id(
    organization_id: uuid.UUID = Depends(current_organization_id),
    db: AsyncSession = Depends(get_db),
) -> uuid.UUID:
    # Resolve role and tenant first. A superadmin's explicit scope is subject to the same flag.
    await active_hr_organization(db, organization_id)
    return organization_id


async def current_client(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    qc: str | None = Cookie(default=None),
) -> Client:
    """Resolves the visitor's device identity from the `qc` cookie.

    Creates a new clients row and sets the cookie on first visit, per
    ARCHITECTURE.md section 2 (clients). Always bumps last_seen_at.
    """
    client = None
    if qc is not None:
        try:
            client = await db.get(Client, uuid.UUID(qc))
        except ValueError:
            client = None

    now = utcnow()
    if client is None:
        client = Client(last_seen_at=now)
        db.add(client)
        await db.flush()
        response.set_cookie(
            key=CLIENT_COOKIE_NAME,
            value=str(client.id),
            httponly=True,
            samesite="lax",
            max_age=CLIENT_COOKIE_MAX_AGE,
            secure=settings.cookie_secure,
        )
    else:
        client.last_seen_at = now

    from app.models.enums import Language
    requested_language = request.headers.get("accept-language", "").split(",")[0].split(";")[0].split("-")[0].lower()
    if requested_language in {item.value for item in Language}:
        client.language = Language(requested_language)
    return client


current_operator = require_role(UserRole.operator.value)
current_registrar = require_role(UserRole.registrar.value)


async def resolve_selected_cabinet(db: AsyncSession, redis: Redis, user: User) -> Cabinet | None:
    """The operator's Redis-stored cabinet selection, valid only while the
    cabinet is live, in their organization, and still assigned to them —
    unassigning an operator revokes the selection instead of leaving it usable."""
    key = f"operator:{user.id}:cabinet"
    cabinet_id_raw = await redis.get(key)
    if cabinet_id_raw is None:
        return None
    try:
        cabinet = await db.get(Cabinet, uuid.UUID(cabinet_id_raw))
    except ValueError:
        cabinet = None
    assignment = None
    if cabinet is not None:
        assignment = await db.get(CabinetOperator, (cabinet.id, user.id))
    if (
        cabinet is None
        or not cabinet.is_active
        or cabinet.organization_id != user.organization_id
        or assignment is None
    ):
        await redis.delete(key)
        return None
    return cabinet


async def current_cabinet(
    user: User = Depends(current_operator),
    db: AsyncSession = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> Cabinet:
    """409 cabinet_not_selected if nothing is selected or the selection was revoked."""
    cabinet = await resolve_selected_cabinet(db, redis, user)
    if cabinet is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail={"code": "cabinet_not_selected"}
        )
    return cabinet


async def get_in_org_or_404(
    db: AsyncSession, model: type, entity_id: uuid.UUID, organization_id: uuid.UUID
):
    """Fetches a row by pk and 404s unless it belongs to organization_id.

    Reused everywhere an /api/admin/* or /api/sa/* route touches an
    organization-scoped entity — access to another organization's entity
    must look identical to it not existing.
    """
    entity = await db.get(model, entity_id)
    if (entity is None or getattr(entity, "organization_id", None) != organization_id
            or getattr(entity, "deleted_at", None) is not None):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    return entity
