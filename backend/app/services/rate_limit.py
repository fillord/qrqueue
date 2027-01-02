import asyncio
import logging
from hashlib import sha256
from redis.exceptions import RedisError
from ipaddress import ip_address

from fastapi import Request
from redis.asyncio import Redis

from app.config import settings
from app.services.errors import ServiceError


def get_client_ip(request: Request) -> str | None:
    """Only expose the API through ingress that overwrites client IP headers."""
    for value in (request.headers.get("cf-connecting-ip"),
                  request.headers.get("x-forwarded-for", "").split(",", 1)[0],
                  request.client.host if request.client else None):
        if not value:
            continue
        try:
            ip = ip_address(value.strip())
        except ValueError:
            return None  # Never trust a shared proxy address on malformed input.
        if not getattr(ip, "scope_id", None):
            return str(getattr(ip, "ipv4_mapped", None) or ip)
        return None
    return None


def client_ip(request: Request) -> str:
    return get_client_ip(request) or "unknown"


async def enforce_rate_limit(
    redis: Redis, *, scope: str, key: str, limit: int, window_seconds: int = 60
) -> None:
    """Fixed-window counter: at most `limit` hits per `window_seconds` for
    (scope, key). Raises rate_limited (429) with retry_after in seconds."""
    if not settings.rate_limit_enabled:
        return
    # No raw phone numbers, login names or IPs in Redis keys or warnings.
    redis_key = f"ratelimit:{scope}:{sha256(key.encode()).hexdigest()}"
    try:
        async with asyncio.timeout(1):
            async with redis.pipeline(transaction=True) as pipe:
                pipe.incr(redis_key)
                pipe.expire(redis_key, window_seconds, nx=True)
                pipe.ttl(redis_key)
                count, _, ttl = await pipe.execute()
    except (RedisError, OSError, TimeoutError):
        logging.getLogger(__name__).warning("Rate limit unavailable for %s; allowing request", scope)
        return
    if count > limit:
        raise ServiceError("rate_limited", 429, retry_after=max(1, ttl))
