"""Reads the identity of a published post from its address. Nothing is fetched."""

import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import parse_qsl, urlencode, urlsplit

Platform = Literal["x", "linkedin", "other"]
X_HOSTS = {"x.com", "twitter.com"}
STATUS = re.compile(
    r"/(?:[A-Za-z0-9_]{1,15}|i|i/web)/status(?:es)?/(\d{1,20})(?:/.*)?$"
)
LINKEDIN = re.compile(
    r"(?:urn:li:|[-_/])(activity|share|ugcPost)[:-](\d{6,25})(?!\d)", re.IGNORECASE
)
TRACKING = re.compile(r"(?i)^(?:utm_.*|fbclid|gclid|ref|ref_src|trk|trackingid|s|t)$")


@dataclass(frozen=True)
class Post:
    platform: Platform
    key: str  # what makes two addresses the same post
    post_id: str | None


def parse(platform: Platform, url: str) -> Post | str:
    """The post, or a plain sentence that says why the address cannot be used."""
    try:
        parts = urlsplit(url)
        host, port = (parts.hostname or "").lower().rstrip("."), parts.port
    except ValueError:
        return "This is not a web address"
    if parts.scheme not in ("http", "https") or "." not in host:
        return "Use a full web address that starts with https://"
    if parts.username is not None or parts.password is not None:
        return "The address contains sign-in details. Remove them first"
    short = re.sub(r"^(?:www|mobile|m)\.", "", host)
    is_linkedin = short == "linkedin.com" or short.endswith(".linkedin.com")
    if platform == "x":
        m = STATUS.match(parts.path) if short in X_HOSTS else None
        if not m:
            return "This is not the address of a post on X"
        number = str(int(m[1]))
        return Post("x", number, number)
    if platform == "linkedin":
        path = re.sub(r"%3a", ":", parts.path, flags=re.IGNORECASE)
        m = LINKEDIN.search(path) if is_linkedin else None
        if not m:
            return "This is not the address of a post on LinkedIn"
        name = {"ugcpost": "ugcPost"}.get(m[1].lower(), m[1].lower())
        return Post("linkedin", f"{name}:{m[2]}", f"{name}:{m[2]}")
    if short in X_HOSTS or is_linkedin:
        return "Choose the platform that this address belongs to"
    query = urlencode(
        sorted((k, v) for k, v in parse_qsl(parts.query) if not TRACKING.match(k))
    )
    place = f"{short}:{port}" if port not in (None, 80, 443) else short
    return Post(
        "other",
        place + (parts.path.rstrip("/") or "/") + (f"?{query}" if query else ""),
        None,
    )


def guess(url: str) -> Post | None:
    """The post behind an address whose platform is not given."""
    platforms: tuple[Platform, ...] = ("x", "linkedin", "other")
    for platform in platforms:
        post = parse(platform, url)
        if isinstance(post, Post):
            return post
    return None
