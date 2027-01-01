"""The shared scanner. Every key here is made up and split, so no scanner mistakes it."""

import time

import pytest

from atlas.core.secrets import MASK, mask, scan

LONG = "a8Kd02mZ" + "q7Xw91LpR4tYs6"


@pytest.mark.parametrize(
    "text",
    [
        "sk-" + "proj-" + LONG,
        "gh" + "p_" + LONG,
        "AK" + "IA" + "QWERTY1234567890",
        "xox" + "b-123456789-" + LONG,
        "-----BEGIN " + "PRIVATE KEY-----\nabc\ndef\n-----END " + "PRIVATE KEY-----",
        "-----BEGIN RSA " + "PRIVATE KEY-----\ncut off",
        "postgres://atlas:" + "hunter22@localhost/db",
        'password = "' + 'hunter22"',
        "DB_PASSWORD=" + LONG,
        '{"api_key": "' + LONG + '"}',
        "Authorization: Bearer " + LONG,
        "ey" + "Jhbgcioijiuzi.eyJzdWIiOiIx.SflKxwRJSMeKKF2QT4",
    ],
)
def test_secrets_are_found_and_removed(text):
    found = scan("Before " + text + " after")
    assert [f.kind for f in found] == ["secret"]
    hidden = mask("Before " + text + " after")
    assert MASK in hidden and hidden.startswith("Before ")
    assert LONG not in hidden and "hunter22" not in hidden and "cut off" not in hidden
    assert not scan(hidden)


@pytest.mark.parametrize(
    "text",
    [
        "The token count is 512.",
        "Set password: required",
        "API_KEY=<your key>",
        "API_KEY=$OPENAI_KEY",
        'token = "xxxxxxxx"',
        "token = tokenizer.encode(text)",
        "secret: nobody knows this",
        "commit 4a139005c5a71db48c6b",
        "Accuracy rose from 61 to 74 of 100 on 2026-12-31.",
        "See https://example.com/a:b for details",
        "Call it at 10:30 with 3 + 4 people",
    ],
)
def test_ordinary_text_is_left_alone(text):
    assert scan(text) == [] and mask(text) == text


def test_contacts_and_private_paths():
    text = "Ask a.b@example.com or +00 000 000 000, see /Users/someone/work/a.py now"
    assert [f.kind for f in scan(text)] == ["contact", "contact", "private_path"]
    assert mask(text) == f"Ask {MASK} or {MASK}, see {MASK} now"


def test_a_finding_never_holds_the_text():
    assert LONG not in repr(scan("api_key=" + LONG))


def test_long_text_is_fast():
    start = time.process_time()
    for text in ("a" * 60_000, "a@" * 30_000, "token " * 10_000, "x://" * 15_000):
        scan(text)
    assert time.process_time() - start < 2
