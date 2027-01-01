"""Synthetic examples of the boundary between prose and technical references."""

from time import perf_counter

import pytest

from atlas.agents.foundry.context import prose


@pytest.mark.parametrize(
    "sentence",
    [
        "Built with Node.js and Next.js",
        "and/or",
        "CI/CD",
        "iOS/Android",
        "TCP/IP",
        "24/7",
        "client/server",
        "3 req/s",
        "12/31/2026",
        "Use `pgvector` for search",
        "import contacts",
        "import speed",
        "https://example.com/docs/start",
        "We use Vue.js, D3.js and Express.js.",
        "Compare 4/5 stars with 3/5 stars.",
        "Ship on 2027/01/03 at 10 MB/s.",
        "Keep the read/write API stable.",
        "A/B/C testing works on Wi-Fi.",
        "The design uses a 16/9 aspect ratio.",
        "Import the list",
        "File formats include .json and .csv.",
        "Read [the guide](https://example.org/src/app.js?tab=api#features).",
        "HTTP://example.org/releases/v1.0/docs/index.html",
        "Support C++/C# and macOS/Linux.",
        "A / B is the ratio.",
        "Commit to weekly updates.",
        "We built Dockerfile and Makefile support.",
        "We use " + "a" * 41 + " as a test string.",
        "Type /help to see the list.",
        "The page is /settings.",
        "Try /new-task, then /Done!",
    ],
)
def test_prose_stays_intact(sentence):
    assert prose(sentence) == sentence


@pytest.mark.parametrize(
    "reference",
    [
        "src/app/main.py",
        "/Users/me/x/secret.txt",
        r"C:\x\y.txt",
        "../a/b.py",
        "prod.env",
        "commit 4f2a9bc1",
        "\x60\x60\x60python\nprint('synthetic')\n\x60\x60\x60",
        'Traceback (most recent call last):\n  File "src/main.py", line 7\n    run()\nValueError: synthetic',
        "~~~sh\necho synthetic\n~~~",
        "/opt/bin/runner",
        "/etc",
        "/Users",
        "/private",
        "/help.py",
        "/help/me/secret",
        "~/help",
        "./help",
        "~/Documents/private",
        "./local",
        r"..\build\run",
        r"src\code\index.TSX",
        "source/config.toml",
        "config/app.env.production",
        ".env.local",
        "Dev.EnVrC",
        "SHA: 4F2A9BC1",
        "a" * 40,
        "F" * 64,
        "pilot@example.org",
    ],
)
def test_reference_is_removed(reference):
    assert prose(reference) == "[removed]"


def test_mixed_prose_and_references():
    assert (
        prose("Node.js runs src/app.js. CI/CD uses ./bin/run.")
        == "Node.js runs [removed]. CI/CD uses [removed]."
    )
    assert (
        prose("See https://example.org/src/app.py or src/app.py")
        == "See https://example.org/src/app.py or [removed]"
    )
    assert "sk-" not in prose("https://example.org/docs?key=sk-" + "A" * 24)
    assert (
        prose(
            "Before\nTraceback (most recent call last):\n  File 'a.py'\nError: private\nAfter"
        )
        == "Before\n[removed]\nAfter"
    )


def test_long_inputs_are_bounded():
    # Exercise near misses and deeply segmented tokens, not just early matches.
    inputs = [
        "a" * 100000,
        "commit" + " " * 100000 + "to weekly updates",
        "unit/" * 15000 + "second",
        "Node.js and CI/CD. " * 5000,
        "." * 80000,
    ]
    start = perf_counter()
    for value in inputs:
        assert prose(value) == value
    assert prose("\x60\x60\x60" + "x" * 100000) == "[removed]"
    assert perf_counter() - start < 5
