"""Sliding-window API rate limiter and request correlation middleware."""

from __future__ import annotations

import threading
import time
import uuid
from collections import defaultdict, deque

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.config import settings


class SlidingWindowLimiter:
    """In-memory per-client sliding window rate limiter."""

    def __init__(self, limit_per_minute: int = settings.rate_limit_requests_per_min) -> None:
        self.limit = limit_per_minute
        self.window_sec = 60.0
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str) -> tuple[bool, int, int]:
        now = time.monotonic()
        cutoff = now - self.window_sec
        with self._lock:
            q = self._hits[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= self.limit:
                reset_in = max(1, int(self.window_sec - (now - q[0])))
                return False, 0, reset_in
            q.append(now)
            remaining = max(0, self.limit - len(q))
            return True, remaining, int(self.window_sec)


limiter = SlidingWindowLimiter()


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Attaches correlation X-Request-ID, execution duration telemetry, and rate-limit headers."""

    async def dispatch(self, request: Request, call_next):
        req_id = request.headers.get("X-Request-ID") or f"req_{uuid.uuid4().hex[:12]}"
        request.state.request_id = req_id

        forwarded_for = request.headers.get("x-forwarded-for", "")
        if forwarded_for:
            client_ip = forwarded_for.split(",")[0].strip()
        else:
            client_ip = request.client.host if request.client else "unknown"
        allowed, remaining, reset_sec = limiter.check(client_ip)

        if not allowed and request.url.path.startswith(settings.api_prefix):
            return JSONResponse(
                status_code=429,
                content={
                    "detail": "Rate limit exceeded. Retry after cooldown.",
                    "request_id": req_id,
                    "retry_after_sec": reset_sec,
                },
                headers={
                    "X-Request-ID": req_id,
                    "X-RateLimit-Limit": str(limiter.limit),
                    "X-RateLimit-Remaining": "0",
                    "Retry-After": str(reset_sec),
                },
            )

        t0 = time.perf_counter()
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - t0) * 1000, 2)
        response.headers["X-Request-ID"] = req_id
        response.headers["X-Response-Time-Ms"] = str(duration_ms)
        response.headers["X-RateLimit-Limit"] = str(limiter.limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        return response
