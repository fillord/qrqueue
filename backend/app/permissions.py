"""Per-admin modules. Device/public/operator credentials are independent."""
from app.models.enums import UserRole

ADMIN_MODULES = ("attendance", "tv", "queues")


def has_module(user, module: str) -> bool:
    return user.role == UserRole.superadmin or (
        user.role == UserRole.org_admin and module in (user.admin_modules or [])
    )


def full_admin(user) -> bool:
    return all(has_module(user, module) for module in ADMIN_MODULES)


def admin_api_modules(path: str, method: str) -> tuple[str, ...] | None:
    """None requires all modules; () denies. Classify the ASGI request path.

    Shared overview/problems/audit/settings can reveal or alter other modules and
    remain full-admin only. New route groups are denied until explicitly mapped.
    """
    if path.startswith("/api/attendance/admin/"):
        return ("attendance",)
    if not path.startswith("/api/admin/"):
        return ()
    section = path.removeprefix("/api/admin/").split("/")[0]
    if path == "/api/admin/organization/qr-poster":
        return ("queues",)
    if section in {"bookings", "queues", "cabinets", "users", "queue-kiosks", "daily-report", "daily-report.xlsx", "analytics"}:
        return ("queues",)
    if section in {"departments", "tv-media"}:
        return ("tv",)
    if section in {"tv-screens", "tv-options"}:
        return ("tv", "queues")
    if section == "announcements" and method in {"GET", "POST"}:
        return ADMIN_MODULES
    if section in {"organization", "subscription"} and method == "GET":
        return ADMIN_MODULES  # Basic branding/timezone, no attendance credentials.
    if section in {"home", "problems", "audit-logs", "organization", "usage", "digest"}:
        return None
    return ()


def admin_page_allowed(user, path: str) -> bool:
    if user.role != UserRole.org_admin:
        return True
    if path == "/profile":
        return True
    if path.startswith("/admin/attendance"):
        return has_module(user, "attendance")
    section = path.removeprefix("/admin/").split("/")[0]
    if section in {"bookings", "queues", "cabinets", "users", "queue-kiosks", "daily-report", "analytics"}:
        return has_module(user, "queues")
    if section == "tv-screens" or path.startswith("/tv/preview/"):
        return has_module(user, "tv") or has_module(user, "queues")
    if section == "signage":
        return has_module(user, "tv")
    return full_admin(user)
