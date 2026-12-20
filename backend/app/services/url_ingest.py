"""SSRF-protected remote URL media fetcher for verification and webhook targets."""

from __future__ import annotations

import ipaddress
import socket
from pathlib import PurePosixPath
from urllib.parse import urlparse

import httpx

from app.config import settings


class UnsafeUrlError(ValueError):
    """Raised when a URL violates scheme or network boundary constraints."""


def validate_public_http_url(url: str) -> str:
    """Ensure URL is http/https and does not resolve to private, loopback, or link-local IP addresses."""
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https"):
        raise UnsafeUrlError("Only http:// and https:// URLs are permitted.")
    if not parsed.hostname:
        raise UnsafeUrlError("URL must include a valid hostname.")

    hostname = parsed.hostname.lower()
    if hostname in {"localhost", "localhost.localdomain"} or hostname.endswith(".local"):
        raise UnsafeUrlError(f"Blocked internal hostname: {hostname}")

    try:
        infos = socket.getaddrinfo(hostname, parsed.port or (443 if parsed.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise UnsafeUrlError(f"Could not resolve hostname '{hostname}': {exc}") from exc

    if not infos:
        raise UnsafeUrlError(f"No DNS records resolved for '{hostname}'.")

    for _, _, _, _, sockaddr in infos:
        ip_str = sockaddr[0]
        ip_obj = ipaddress.ip_address(ip_str)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise UnsafeUrlError(f"Blocked non-public target IP ({ip_str}) for host '{hostname}'.")

    return parsed.geturl()


async def fetch_remote_media(url: str) -> tuple[bytes, str, str]:
    """Fetch remote media cleanly with SSRF protection and strict byte size ceiling."""
    current_url = validate_public_http_url(url)

    async with httpx.AsyncClient(
        timeout=settings.url_fetch_timeout_sec,
        follow_redirects=False,
        headers={"User-Agent": "PramaanVerifier/1.0 (+https://pramaan.local)"},
    ) as client:
        for _ in range(3):
            async with client.stream("GET", current_url) as resp:
                if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get("location"):
                    current_url = validate_public_http_url(resp.headers["location"])
                    continue
                if resp.status_code >= 400:
                    raise ValueError(f"Remote host returned HTTP {resp.status_code}.")

                content_length = resp.headers.get("content-length")
                if content_length and content_length.isdigit() and int(content_length) > settings.max_upload_bytes:
                    raise ValueError(f"Remote payload exceeds {settings.max_upload_bytes // (1024 * 1024)} MB cap.")

                chunks: list[bytes] = []
                total = 0
                async for chunk in resp.aiter_bytes(chunk_size=65536):
                    total += len(chunk)
                    if total > settings.max_upload_bytes:
                        raise ValueError(f"Remote stream exceeded {settings.max_upload_bytes // (1024 * 1024)} MB cap.")
                    chunks.append(chunk)

                raw_bytes = b"".join(chunks)
                mime_type = (resp.headers.get("content-type") or "application/octet-stream").split(";")[0].strip()
                filename = PurePosixPath(urlparse(current_url).path).name or "remote_media"
                return raw_bytes, filename, mime_type

    raise ValueError("Too many redirects while fetching remote media URL.")
