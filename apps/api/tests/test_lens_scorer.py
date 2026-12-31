import json
import random
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
CLI = ROOT / "apps/api/src/atlas/lens_scorer.py"
FIXTURES = ROOT / "Atlas_build/fixtures"


def run(data: bytes) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run([sys.executable, str(CLI)], input=data, capture_output=True)


def row(**over: object) -> dict[str, object]:
    return {"id": "x", "expected": 1, "a": 1, "b": 1} | over


def dump(*rows: object) -> bytes:
    return "\n".join(json.dumps(r) for r in rows).encode()


def test_golden_fixture() -> None:
    done = run((FIXTURES / "paired.jsonl").read_bytes())
    assert done.returncode == 0
    assert json.loads(done.stdout) == json.loads((FIXTURES / "expected.json").read_text())


def test_empty_input_has_no_delta() -> None:
    out = json.loads(run(b"").stdout)
    assert out["eligible"] == 0 and out["matched_delta_pp"] is None


def test_all_unmatched_still_counts_passes() -> None:
    out = json.loads(run(dump(row(a=None), row(id="y", b=None))).stdout)
    assert (out["passes_a"], out["passes_b"], out["matched"]) == (1, 1, 0)
    assert out["matched_delta_pp"] is None


def test_shuffling_does_not_change_scores() -> None:
    rng = random.Random(7)
    rows = [
        row(id=f"r{i}", expected=rng.randint(0, 1), a=rng.choice([0, 1, None]), b=rng.randint(0, 1))
        for i in range(300)
    ]
    first = json.loads(run(dump(*rows)).stdout)
    rng.shuffle(rows)
    assert json.loads(run(dump(*rows)).stdout) == first


@pytest.mark.parametrize(
    ("data", "code"),
    [
        (dump(row(), row()), "duplicate_id"),
        (dump(row(extra=1)), "wrong_keys"),
        (dump({"id": "x", "expected": 1, "a": 1}), "wrong_keys"),
        (dump(row(expected=True)), "invalid_expected"),
        (dump(row(expected=None)), "invalid_expected"),
        (dump(row(a=1.0)), "invalid_answer"),
        (dump(row(b=False)), "invalid_answer"),
        (dump(row(a=2)), "invalid_answer"),
        (dump(row(id="")), "invalid_id"),
        (dump(row(id=3)), "invalid_id"),
        (dump([1]), "not_an_object"),
        (b"{oops", "invalid_json"),
        (b'{"id":"x","id":"y","expected":1,"a":1,"b":1}', "duplicate_key"),
        (b"\xff\xfe", "invalid_utf8"),
    ],
)
def test_invalid_input_fails_without_partial_output(data: bytes, code: str) -> None:
    done = run(data)
    assert done.returncode == 2
    assert done.stdout == b""
    assert json.loads(done.stderr)["error"] == code
