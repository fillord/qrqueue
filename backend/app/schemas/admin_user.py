from datetime import datetime

from app.schemas.validation import Name, Password, PatchModel
import uuid

from pydantic import BaseModel, EmailStr, Field
from app.schemas.permissions import AdminModules

from app.models.enums import UserRole
from typing import Literal


class AdminCreate(BaseModel):
    email: EmailStr
    password: Password
    full_name: Name
    admin_modules: AdminModules = Field(default_factory=lambda: ["attendance", "tv", "queues"])


class AdminUpdate(PatchModel):
    admin_modules: AdminModules | None = None
    email: EmailStr | None = None
    full_name: Name | None = None
    password: Password | None = None
    is_active: bool | None = None
    reset_totp: bool | None = None


class UserCreate(BaseModel):
    admin_modules: AdminModules = Field(default_factory=lambda: ["attendance", "tv", "queues"])
    email: EmailStr
    password: Password
    full_name: Name
    role: Literal[UserRole.org_admin, UserRole.operator, UserRole.registrar]
    organization_id: uuid.UUID


class UserUpdate(PatchModel):
    admin_modules: AdminModules | None = None
    email: EmailStr | None = None
    full_name: Name | None = None
    password: Password | None = None
    role: Literal[UserRole.org_admin, UserRole.operator, UserRole.registrar] | None = None
    is_active: bool | None = None
    reset_totp: bool | None = None


class AdminOut(BaseModel):
    admin_modules: list[str]
    id: uuid.UUID
    email: str
    full_name: str
    role: UserRole
    organization_id: uuid.UUID
    is_active: bool
    totp_enabled: bool = False
    deleted_at: datetime | None = None

    model_config = {"from_attributes": True}


class UserDirectoryOut(BaseModel):
    admin_modules: list[str]
    id: uuid.UUID
    email: str
    full_name: str
    role: UserRole
    organization_id: uuid.UUID | None
    organization_name: str | None
    is_active: bool
    totp_enabled: bool
    deleted_at: datetime | None = None
