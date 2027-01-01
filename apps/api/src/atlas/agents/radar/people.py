"""Takes people out of text and addresses before anything is stored. Pure functions.

It knows the usual shapes of names, handles and numbers, not every one. So an
import is always shown to the owner, already masked, before it is saved.
"""

import hashlib
import hmac
import re
import unicodedata
from collections.abc import Iterable
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from atlas.core.secrets import MASK, mask, scan

LINK = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)
HANDLE = re.compile(r"(?<![\w/.@])@\w[\w.-]{0,60}\w|(?<![\w/])/?u/[\w-]{2,40}")
# Ten to thirteen digits in groups. Thousands and dates are not phone numbers.
PHONE = re.compile(
    r"(?<![\w.,/:-])\(?\d{2,5}\)?(?:[ .-]{0,2}\(?\d{2,5}\)?){2,4}(?![\w-])"
)
# With the country first, or right after a word such as "Phone:".
PHONE_FULL = re.compile(
    r"(?<![\w/.-])\+?\d{1,3}[ .-]\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}(?![\w-])"
    r"|(?<=[A-Za-z]:)\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}(?![\w-])"
)
NOT_PHONE = re.compile(r"\d{1,3}(?:[ .]\d{3})+$|\d{4}-\d\d-\d\d|\d\d[-.]\d\d[-.]\d{4}")
_NAME = r"[^\W\d_a-z][\w'\u2019-]*(?:[ ][^\W\d_a-z][\w'\u2019-]*){0,2}"
NAMED = re.compile(
    rf"(?:\b(?:[Mm]y name is|[Nn]ame:|[Ff]rom:|[Aa]uthor:|[Rr]egards,|[Cc]heers,|[Tt]hanks,|Mr\.?|Mrs\.?|Ms\.?|Dr\.?)\s{{1,3}}"
    rf")(?P<a>{_NAME})"
    rf"|\bI(?:['\u2019]m| am) (?P<b>{_NAME})(?= from\b| at\b|,)"
)
# "Too slow - Jane Doe" and "Thanks Ravi Kumar!". One word after a dash is more often
# a product, so it stays, and so does every name that the caller wants to keep.
_FULL = r"[^\W\d_a-z][a-z\u00df-\u00ff'\u2019]+(?:[ ][^\W\d_a-z]\.)?(?:[ ][^\W\d_a-z][\w'\u2019-]+){1,2}"
SIGNED = re.compile(
    rf"(?<=\s)[-\u2013\u2014]{{1,2}}\s{{0,2}}(?P<a>{_FULL})(?=[\s.]*(?:$|\n))"
)
GREETED = re.compile(
    rf"\b(?:[Tt]hanks|[Tt]hank you|[Tt]hx|[Hh]i|[Hh]ello|[Hh]ey|[Dd]ear|[Cc]heers|[Rr]egards|[Kk]udos to)(?: to)?,?\s{{1,3}}(?P<a>{_NAME})"
)
# A name alone on a line after a dash is a signature, but not within a list.
SIGNED_LINE = re.compile(
    rf"(?:^|(?<=\n))[ \t]{{0,3}}[\u2014\u2013-]{{1,2}}[ \t]{{0,2}}(?P<a>{_NAME}(?:[ ][^\W\d_a-z]\.)?)[ \t.]*(?=$|\n)"
)
BULLET = re.compile(r"\s*(?:[-*\u2022\u2013\u2014]|\d+[.)])\s*\S")
GROUP = re.compile(
    r"\s+(?:team|devs?|developers|folks|support|community|users)\b", re.IGNORECASE
)
PRODUCT = re.compile(
    r"\b(?:App|Apps|Docs|Notes|Pro|Plus|Studio|Code|Cloud|Desktop|Mobile|Web|Editor|Writer|Office|Suite|AI|API|Team|Support|World|All|Everyone)\b"
)
TRACKING = re.compile(
    r"^(?:utm_.*|fbclid|gclid|igshid|mc_[ce]id|ref|ref_src|ref_url|si|share_id|feature)$",
    re.IGNORECASE,
)
PROFILE = ("u", "user", "users", "profile", "in", "people")
MINE = re.compile(r"user-[0-9a-f]{12}$")


def reference(secret: str, name: str) -> str:
    """The same person gets the same reference here, and nobody can look it up."""
    plain = unicodedata.normalize("NFKC", name).strip().casefold()
    plain = re.sub(r"\s+", " ", re.sub(r"^(?:@|/?u/)", "", plain))
    return hmac.new(secret.encode(), plain.encode(), hashlib.sha256).hexdigest()[:32]


def _segment(secret: str, name: str) -> str:
    return name if MINE.match(name) else "user-" + reference(secret, name)[:12]


def address(secret: str, url: str) -> tuple[str, str | None] | None:
    """(the address to store, what post it names). None when it is no address.

    The second is None for a home page or a profile: those name no single post.
    """
    try:
        parts = urlsplit(url.strip())
        host, port = (parts.hostname or "").lower(), parts.port
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not host:
        return None
    host = re.sub(r"^(?:www|m|mobile|old|new|amp)\.(?=.+\.)", "", host)
    host = {"twitter.com": "x.com", "np.reddit.com": "reddit.com"}.get(host, host)
    if port and port not in (80, 443):
        host += f":{port}"
    path = [p for p in parts.path.split("/") if p]
    query = [
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if not TRACKING.match(k)
    ]
    names_post = bool(path or query)
    if host == "x.com":
        query = []
        if len(path) >= 3 and path[1] == "status":
            path = ["i", "status", path[2]]
        else:
            names_post = path[:2] == ["i", "status"] and len(path) > 2
            if path and path[0] != "i":
                path = [_segment(secret, path[0]), *path[1:]]
    if host == "reddit.com" and len(path) >= 4 and path[2] == "comments":
        # The words of the title are optional in the address, the numbers are not.
        path = path[:4] + (["_", path[5]] if len(path) > 5 else [])
    if host == "linkedin.com" and path[:1] == ["posts"]:
        found = re.search(r"(?:activity|share|ugcPost)-(\d{6,})", path[-1])
        names_post = bool(found)
        path = (
            ["feed", "update", f"urn:li:activity:{found[1]}"]
            if found
            else ["posts", _segment(secret, path[-1])]
        )
    for i, p in enumerate(path):
        after = path[i - 1].lower() in PROFILE if i else False
        if p[0] in "@~" and len(p) > 1 or after:
            path[i] = _segment(secret, p.lstrip("@~"))
            names_post = names_post and i + 1 < len(path)
    fragment = parts.fragment if re.fullmatch(r"[\w-]*\d[\w-]*", parts.fragment) else ""
    clean = urlunsplit(("https", host, "/" + "/".join(path), "", ""))
    clean += "?" + urlencode(sorted(query)) if query else ""
    clean += "#" + fragment if fragment else ""
    stored = mask(clean)
    return stored[:2000], clean if names_post else None


def posts(secret: str, text: str) -> list[str]:
    """The posts that a text links to."""
    found = (address(secret, m[0].rstrip(".,;:!?)]}")) for m in LINK.finditer(text))
    return list(dict.fromkeys(f[1] for f in found if f and f[1]))


def _names(names: Iterable[str]) -> re.Pattern[str] | None:
    words: set[str] = set()
    for name in names:
        name = name.strip().lstrip("@").removeprefix("u/")
        if len(name) >= 3:
            words.add(re.escape(name))
    if not words:
        return None
    longest = sorted(words, key=lambda w: (-len(w), w))
    return re.compile(rf"(?<!\w)(?:{'|'.join(longest)})(?!\w)", re.IGNORECASE)


def _listed(m: re.Match[str]) -> bool:
    """Whether the line belongs to a list: beside another item, or after a colon."""
    before = m.string[: m.start()].rstrip().rpartition("\n")[2]
    after = m.string[m.end() :].lstrip().partition("\n")[0]
    return bool(before.endswith(":") or BULLET.match(before) or BULLET.match(after))


def without_people(
    secret: str, text: str, names: Iterable[str] = (), keep: Iterable[str] = ()
) -> tuple[str, int]:
    """The text without contact details and names, and how many were removed.

    `keep` holds the products that are compared: "- Google Docs" is no signature.
    """
    products = {k.casefold() for k in keep}
    count = 0

    def gone(m: re.Match[str]) -> str:
        nonlocal count
        group = next((g for g in ("a", "b") if g in m.re.groupindex and m[g]), None)
        if group is None:
            count += 1
            return MASK
        if m[group] == MASK:
            return m[0]
        if m.re in (SIGNED, SIGNED_LINE, GREETED) and (
            PRODUCT.search(m[group]) or m[group].casefold() in products
        ):
            return m[0]
        if m.re is GREETED and GROUP.match(m.string, m.end()):
            return m[0]
        if m.re is SIGNED_LINE and _listed(m):
            return m[0]
        count += 1
        start, end = m.start(group) - m.start(), m.end(group) - m.start()
        return m[0][:start] + MASK + m[0][end:]

    def phone(m: re.Match[str]) -> str:
        digits = sum(c.isdigit() for c in m[0])
        if not 10 <= digits <= 13 or NOT_PHONE.match(m[0]):
            return m[0]
        return gone(m)

    def link(m: re.Match[str]) -> str:
        whole = m[0].rstrip(".,;:!?)]}")
        found = address(secret, whole)
        return (found[0] if found else MASK) + m[0][len(whole) :]

    # Addresses are kept apart, so that no rule for text cuts them.
    parts, at = [], 0
    for m in [*LINK.finditer(text), None]:
        piece = text[at : m.start() if m else len(text)]
        count += len(scan(piece))
        piece = HANDLE.sub(gone, mask(piece))
        piece = PHONE.sub(phone, PHONE_FULL.sub(phone, piece))
        if known := _names(names):
            piece = known.sub(gone, piece)
        piece = SIGNED_LINE.sub(gone, NAMED.sub(gone, piece))
        piece = SIGNED.sub(gone, piece)
        parts.append(GREETED.sub(gone, piece))
        if m:
            parts.append(link(m))
            at = m.end()
    return "".join(parts), count
