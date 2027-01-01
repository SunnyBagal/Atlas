"""Counts a post the way X publishes it. Pure functions, no I/O.

Sources, read on 2027-01-01:
- https://docs.x.com/fundamentals/counting-characters : NFC, every emoji counts 2
  whatever its parts are, every detected URL counts 23.
- https://github.com/twitter/twitter-text/blob/master/config/v3.json : the ranges
  that weigh 1, everything else weighs 2, URLs 23.

The documents do not settle everything: which bare names become links, or which
joined emoji are known. There `certain` is false and `used` is the higher reading.
"""

# ruff: noqa: SIM905 - word lists read better as text

import re
import unicodedata
from dataclasses import dataclass

URL_LENGTH = 23
LIGHT = ((0, 4351), (8192, 8205), (8208, 8223), (8242, 8247))
JOINER, EMOJI_STYLE, KEYCAP = 0x200D, 0xFE0F, 0x20E3


@dataclass(frozen=True)
class Count:
    used: int
    limit: int | None
    over: bool
    certain: bool


def _points(spec: str) -> frozenset[int]:
    found: set[int] = set()
    for part in spec.split():
        low, _, high = part.partition("-")
        found.update(range(int(low, 16), int(high or low, 16) + 1))
    return frozenset(found)


# Older characters that are emoji, or become one with U+FE0F.
SYMBOLS = _points(
    "A9 AE 203C 2049 2122 2139 2194-2199 21A9-21AA 231A-231B 2328 23CF 23E9-23F3"
    " 23F8-23FA 24C2 25AA-25AB 25B6 25C0 25FB-25FE 2600-2604 260E 2611 2614-2615 2618"
    " 261D 2620 2622-2623 2626 262A 262E-262F 2638-263A 2640 2642 2648-2653 265F-2660"
    " 2663 2665-2666 2668 267B 267E-267F 2692-2697 2699 269B-269C 26A0-26A1 26A7"
    " 26AA-26AB 26B0-26B1 26BD-26BE 26C4-26C5 26C8 26CE-26CF 26D1 26D3-26D4 26E9-26EA"
    " 26F0-26F5 26F7-26FA 26FD 2702 2705 2708-270D 270F 2712 2714 2716 271D 2721 2728"
    " 2733-2734 2744 2747 274C 274E 2753-2755 2757 2763-2764 2795-2797 27A1 27B0 27BF"
    " 2934-2935 2B05-2B07 2B1B-2B1C 2B50 2B55 3030 303D 3297 3299"
)
# Emoji that take a skin tone.
HANDS = _points(
    "261D 26F9 270A-270D 1F385 1F3C2-1F3C4 1F3C7 1F3CA-1F3CC 1F442-1F443 1F446-1F450"
    " 1F466-1F478 1F47C 1F481-1F483 1F485-1F487 1F48F 1F491 1F4AA 1F574-1F575 1F57A"
    " 1F590 1F595-1F596 1F645-1F647 1F64B-1F64F 1F6A3 1F6B4-1F6B6 1F6C0 1F6CC 1F90C"
    " 1F90F 1F918-1F91F 1F926 1F930-1F939 1F93C-1F93E 1F977 1F9B5-1F9B6 1F9B8-1F9B9"
    " 1F9BB 1F9CD-1F9CF 1F9D1-1F9DD 1FAC3-1FAC5 1FAF0-1FAF8"
)
PEOPLE = _points("1F466-1F469 1F476 1F9D1")
# What may follow a person: partners, signs of sex, and professions.
ROLES = PEOPLE | _points(
    "2640 2642 2695-2696 2708 2764 1F33E 1F373 1F37C 1F384 1F393 1F3A4 1F3A8 1F3EB"
    " 1F3ED 1F48B 1F4BB 1F4BC 1F527 1F52C 1F680 1F692 1F91D 1F9AF-1F9B3 1F9BC-1F9BD"
)
PAIRS = {
    (0x1F3F3, 0x1F308),
    (0x1F3F3, 0x26A7),
    (0x1F3F4, 0x2620),
    (0x1F415, 0x1F9BA),
    (0x1F408, 0x2B1B),
    (0x1F43B, 0x2744),
    (0x1F441, 0x1F5E8),
    (0x1F62E, 0x1F4A8),
    (0x1F635, 0x1F4AB),
    (0x1F636, 0x1F32B),
    (0x2764, 0x1F525),
    (0x2764, 0x1FA79),
}
FLAGS = frozenset(
    (
        "AC AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM"
        " BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CP CR CU CV CW CX"
        " CY CZ DE DG DJ DK DM DO DZ EA EC EE EG EH ER ES ET EU FI FJ FK FM FO FR GA GB GD GE"
        " GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU IC ID IE IL IM IN IO"
        " IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU"
        " LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE"
        " NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS"
        " RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TA TC TD TF TG"
        " TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM UN US UY UZ VA VC VE VG VI VN VU WF WS"
        " XK YE YT ZA ZM ZW"
    ).split()
)
REGIONS = ("gbeng", "gbsct", "gbwls")
# Endings that are certainly in use. Any other ending makes the count uncertain.
ENDINGS = frozenset(
    "com org net edu gov io dev ai app co me info blog tech xyz uk in us de fr eu ca au jp".split()
)
ADDRESS = re.compile(r"https?://\S+", re.IGNORECASE)
HOST = re.compile(
    r"https?://(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,})(?::\d+)?(?=[/?#]|$)",
    re.IGNORECASE,
)
OUTSIDE = re.compile(r"[^A-Za-z0-9!*';:=+,.$/%#\[\]_~@|&?-]")
BARE = re.compile(
    r"(?<![\w@#$./-])(?:[a-z0-9-]+\.)+([a-z]{2,})(?![\w@])(?:/\S*)?",
    re.IGNORECASE | re.ASCII,
)
TRAILING = ".,;:!?'\"*~|]["


def weight(point: int) -> int:
    return 1 if any(low <= point <= high for low, high in LIGHT) else 2


def _is_emoji(point: int) -> bool:
    return point in SYMBOLS or 0x1F000 <= point <= 0x1FAFF


def _tone(point: int) -> bool:
    return 0x1F3FB <= point <= 0x1F3FF


def _special(p: list[int], i: int) -> tuple[int, int, bool] | None:
    """Keycaps, flags and regional flags."""
    if chr(p[i]) in "0123456789#*":
        if p[i + 1 : i + 3] == [EMOJI_STYLE, KEYCAP]:
            return i + 3, 2, True
        if p[i + 1 : i + 2] == [KEYCAP]:
            return i + 2, 3, False
    if 0x1F1E6 <= p[i] <= 0x1F1FF:
        pair = [chr(c - 0x1F1E6 + 65) for c in p[i : i + 2] if 0x1F1E6 <= c <= 0x1F1FF]
        if "".join(pair) in FLAGS:
            return i + 2, 2, True
        return i + 1, 2, False
    if p[i] == 0x1F3F4 and p[i + 1 : i + 2] and 0xE0020 <= p[i + 1] <= 0xE007F:
        end = i + 1
        while end < len(p) and 0xE0020 <= p[end] <= 0xE007F:
            end += 1
        name = "".join(chr(c - 0xE0000) for c in p[i + 1 : end - 1])
        if p[end - 1] == 0xE007F and name in REGIONS:
            return end, 2, True
        return end, 2 * (end - i), False
    return None


def _emoji(p: list[int], i: int) -> tuple[int, int, bool]:
    """(end, weight, certain) of the emoji that starts at `i`."""
    parts: list[int] = []
    certain, at, literal = True, i, 0
    while at < len(p) and _is_emoji(p[at]) and not _tone(p[at]):
        parts.append(p[at])
        literal += weight(p[at])
        at += 1
        if at < len(p) and p[at] == EMOJI_STYLE:
            literal, at = literal + 2, at + 1
        if at < len(p) and _tone(p[at]):
            certain = certain and parts[-1] in HANDS
            literal, at = literal + 2, at + 1
        if at + 1 < len(p) and p[at] == JOINER and _is_emoji(p[at + 1]):
            literal, at = literal + 1, at + 1
            continue
        break
    if not parts:  # a skin tone on its own
        return i + 1, 2, True
    if len(parts) > 1:
        known = tuple(parts) in PAIRS or (
            (parts[0] in PEOPLE or len(parts) == 2 and parts[0] in HANDS)
            and all(x in ROLES for x in parts[1:])
        )
        certain = certain and known
    if parts[0] in (0xA9, 0xAE):  # a letter-like sign or an emoji
        certain = False
    return at, 2 if certain else max(2, literal), certain


def _plain(text: str) -> tuple[int, bool]:
    points = [ord(c) for c in text]
    used, certain, i = 0, True, 0
    while i < len(points):
        found = _special(points, i)
        if found is None and _is_emoji(points[i]):
            found = _emoji(points, i)
        if found:
            i, n, sure = found
            used, certain = used + n, certain and sure
            continue
        used += weight(points[i])
        # Invisible, unassigned and control characters may be dropped or refused.
        if unicodedata.category(text[i]) in ("Cf", "Cn", "Co", "Cc") or (
            0xFE00 <= points[i] <= 0xFE0F
        ):
            certain = certain and text[i] in "\n\t"
        i += 1
    return used, certain


def _address(text: str, before: str) -> tuple[int, int, bool]:
    """(length of the part that is a link, weight, certain)."""
    cut = OUTSIDE.search(text)
    link = (text[: cut.start()] if cut else text).rstrip(TRAILING)
    host = HOST.match(link)
    certain = bool(
        host
        and host[1].lower() in ENDINGS
        and not (before and (before.isalnum() or before in "@#$/-_."))
        and not (cut and text[cut.start()] not in ')}>"”’»')
        and re.search(r"[A-Za-z0-9/=_#&+-]$", link)
        and "(" not in text
    )
    return (
        len(link),
        URL_LENGTH if certain else max(URL_LENGTH, _plain(link)[0]),
        certain,
    )


def measure(text: str) -> tuple[int, bool]:
    """(weighted length, whether the published rules settle it)."""
    text = unicodedata.normalize("NFC", text)
    used, certain, at = 0, True, 0
    spans: list[tuple[int, int, int, bool]] = []
    for m in ADDRESS.finditer(text):
        size, n, sure = _address(m[0], text[m.start() - 1 : m.start()])
        spans.append((m.start(), m.start() + size, n, sure))
    for m in BARE.finditer(text):
        if any(a < m.end() and m.start() < b for a, b, _, _ in spans):
            continue
        ending = m[1].lower()
        if ending in ENDINGS or len(ending) == 2:
            link = m[0].rstrip(TRAILING + ")")
            n = max(URL_LENGTH, _plain(link)[0])
            spans.append((m.start(), m.start() + len(link), n, False))
    for start, end, n, sure in sorted(spans):
        plain, clear = _plain(text[at:start])
        used, certain, at = used + plain + n, certain and clear and sure, end
    plain, clear = _plain(text[at:])
    return used + plain, certain and clear


def count(text: str, limit: int | None) -> Count:
    """Without a limit there are no published weights to apply: plain characters."""
    if limit is None:
        return Count(len(unicodedata.normalize("NFC", text)), None, False, True)
    used, certain = measure(text)
    return Count(used, limit, used > limit, certain)
