"""Parity harness comparing Python reference scorer and Blood native scorer.

Usage:
  python3 experiments/blood/lens/parity_test.py
  pytest experiments/blood/lens/parity_test.py
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import os
import random
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
PY_CLI = ROOT / "apps/api/src/atlas/lens_scorer.py"
BLOOD_BIN = ROOT / "experiments/blood/lens/build/lens"
FIXTURES = ROOT / "Atlas_build/fixtures"
PYTHON_BIN = os.environ.get("ATLAS_PYTHON", sys.executable)


def run_both(data: bytes) -> tuple[subprocess.CompletedProcess[bytes], subprocess.CompletedProcess[bytes]]:
    py = subprocess.run([PYTHON_BIN, str(PY_CLI)], input=data, capture_output=True)
    bl = subprocess.run([str(BLOOD_BIN)], input=data, capture_output=True)
    return py, bl


def assert_parity(name: str, data: bytes, *, strict_error_code: bool = True) -> list[str]:
    mismatches: list[str] = []
    py, bl = run_both(data)

    if py.returncode != bl.returncode:
        mismatches.append(
            f"[{name}] returncode mismatch: py={py.returncode} (err={py.stderr!r}) "
            f"vs blood={bl.returncode} (err={bl.stderr!r})"
        )
        return mismatches

    if py.returncode == 0:
        if bl.stderr != b"":
            mismatches.append(f"[{name}] blood non-empty stderr on success: {bl.stderr!r}")
        try:
            py_obj = json.loads(py.stdout.decode("utf-8"))
        except Exception as exc:
            mismatches.append(f"[{name}] python stdout invalid JSON: {exc}")
            return mismatches
        try:
            bl_obj = json.loads(bl.stdout.decode("utf-8"))
        except Exception as exc:
            mismatches.append(f"[{name}] blood stdout invalid JSON: {exc} raw={bl.stdout!r}")
            return mismatches

        if py_obj != bl_obj:
            mismatches.append(f"[{name}] JSON value mismatch: py={py_obj!r} vs blood={bl_obj!r}")
        else:
            py_d = py_obj["matched_delta_pp"]
            bl_d = bl_obj["matched_delta_pp"]
            if type(py_d) is not type(bl_d):
                mismatches.append(
                    f"[{name}] matched_delta_pp type mismatch: py={py_d!r} ({type(py_d).__name__}) "
                    f"vs blood={bl_d!r} ({type(bl_d).__name__})"
                )
            elif isinstance(py_d, float) and py_d != bl_d:
                mismatches.append(f"[{name}] matched_delta_pp float mismatch: py={py_d!r} vs blood={bl_d!r}")
    else:
        if py.returncode != 2 or bl.returncode != 2:
            mismatches.append(f"[{name}] expected exit 2 on failure: py={py.returncode} blood={bl.returncode}")
        if bl.stdout != b"":
            mismatches.append(f"[{name}] blood wrote to stdout on failure: {bl.stdout!r}")
        if py.stdout != b"":
            mismatches.append(f"[{name}] python wrote to stdout on failure: {py.stdout!r}")
        try:
            py_err = json.loads(py.stderr.decode("utf-8"))
            bl_err = json.loads(bl.stderr.decode("utf-8"))
        except Exception as exc:
            mismatches.append(f"[{name}] stderr invalid JSON: {exc} py={py.stderr!r} blood={bl.stderr!r}")
            return mismatches
        if strict_error_code and py_err != bl_err:
            mismatches.append(f"[{name}] stderr error JSON differs: py={py_err!r} vs blood={bl_err!r}")

    return mismatches


def row(**over: Any) -> dict[str, Any]:
    return {"id": "x", "expected": 1, "a": 1, "b": 1} | over


def dump(*rows: Any, sep: str = "\n", trailing: str = "\n") -> bytes:
    return (sep.join(json.dumps(r, ensure_ascii=False) for r in rows) + trailing).encode("utf-8")


def deterministic_cases() -> list[tuple[str, bytes]]:
    cases: list[tuple[str, bytes]] = [
        ("golden_fixture", (FIXTURES / "paired.jsonl").read_bytes()),
        ("empty", b""),
        ("blank_lines_only", b"   \n\t\r\n\n  \r\n"),
        ("crlf_and_blanks", b"\r\n{\"id\":\"a\",\"expected\":1,\"a\":1,\"b\":0}\r\n  \t \r\n{\"id\":\"b\",\"expected\":0,\"a\":0,\"b\":1}\r\n"),
        ("no_trailing_newline", b"{\"id\":\"a\",\"expected\":1,\"a\":1,\"b\":1}"),
        ("all_unmatched", dump(row(id="u1", a=None, b=1), row(id="u2", a=0, b=None), row(id="u3", a=None, b=None))),
        ("all_improved", dump(row(id="i1", expected=1, a=0, b=1), row(id="i2", expected=0, a=1, b=0))),
        ("all_regressed", dump(row(id="r1", expected=1, a=1, b=0), row(id="r2", expected=0, a=0, b=1))),
        ("delta_one_third", dump(row(id="a", expected=1, a=0, b=1), row(id="b", expected=1, a=1, b=1), row(id="c", expected=0, a=0, b=0))),
        ("delta_neg_two_thirds", dump(row(id="a", expected=1, a=1, b=0), row(id="b", expected=0, a=0, b=1), row(id="c", expected=0, a=0, b=0))),
        ("delta_one_seventh", dump(
            row(id="1", expected=1, a=0, b=1),
            *[row(id=str(i), expected=1, a=1, b=1) for i in range(2, 8)],
        )),
        ("minus_zero_valid", b'{"id":"mz","expected":-0,"a":-0,"b":1}\n'),
        ("unicode_and_escapes", (
            '{"id":"café-日本語-🚀","expected":1,"a":1,"b":0}\n'
            '{"id":"quote\\"slash\\\\nl\\ntab\\tctrl\\u0000\\u001f","expected":0,"a":1,"b":0}\n'
            '{"id":"\\ud83d\\ude00","expected":1,"a":1,"b":1}\n'
            '{"id":"line\\u2028sep\\u2029par","expected":0,"a":0,"b":0}\n'
            '{"\\u0069d":"escaped-key","expected":1,"a":null,"b":1}\n'
        ).encode("utf-8")),
        ("literal_u2028_in_id", '{"id":"a\u2028b","expected":1,"a":1,"b":1}\n'.encode("utf-8")),
        # Rejection cases
        ("dup_id_exact", dump(row(id="dup"), row(id="dup"))),
        ("dup_id_escaped_vs_literal", b'{"id":"a","expected":1,"a":1,"b":1}\n{"id":"\\u0061","expected":1,"a":1,"b":1}\n'),
        ("dup_id_after_valid", dump(row(id="ok1"), row(id="ok2"), row(id="ok1"))),
        ("dup_key_top", b'{"id":"x","id":"y","expected":1,"a":1,"b":1}\n'),
        ("dup_key_escaped", b'{"\\u0069d":"x","id":"y","expected":1,"a":1,"b":1}\n'),
        ("dup_key_extra", b'{"x":1,"x":2}\n'),
        ("dup_key_nested_in_val", b'{"id":{"k":1,"k":2},"expected":1,"a":1,"b":1}\n'),
        ("dup_key_nested_in_array", b'[{"k":1,"k":2}]\n'),
        ("extra_key", dump(row(extra=1))),
        ("missing_key", dump({"id": "x", "expected": 1, "a": 1})),
        ("empty_object", b"{}\n"),
        ("expected_bool_true", dump(row(expected=True))),
        ("expected_bool_false", dump(row(expected=False))),
        ("expected_null", dump(row(expected=None))),
        ("expected_float_1_0", b'{"id":"x","expected":1.0,"a":1,"b":1}\n'),
        ("expected_float_0_0", b'{"id":"x","expected":0.0,"a":1,"b":1}\n'),
        ("expected_sci_1e0", b'{"id":"x","expected":1e0,"a":1,"b":1}\n'),
        ("expected_large_int", b'{"id":"x","expected":999999999999999999999999999999999999,"a":1,"b":1}\n'),
        ("expected_neg_large_int", b'{"id":"x","expected":-999999999999999999999999999999999999,"a":1,"b":1}\n'),
        ("expected_two", dump(row(expected=2))),
        ("expected_neg_one", dump(row(expected=-1))),
        ("a_float_1_0", b'{"id":"x","expected":1,"a":1.0,"b":1}\n'),
        ("b_float_0_0", b'{"id":"x","expected":1,"a":1,"b":0.0}\n'),
        ("a_sci_0e0", b'{"id":"x","expected":1,"a":0e0,"b":1}\n'),
        ("a_bool_true", dump(row(a=True))),
        ("b_bool_false", dump(row(b=False))),
        ("a_large_int", b'{"id":"x","expected":1,"a":123456789012345678901234567890,"b":1}\n'),
        ("b_two", dump(row(b=2))),
        ("a_string", dump(row(a="1"))),
        ("id_empty", dump(row(id=""))),
        ("id_int", dump(row(id=3))),
        ("id_null", dump(row(id=None))),
        ("id_array", dump(row(id=[]))),
        ("id_lone_surrogate", b'{"id":"\\ud800","expected":1,"a":1,"b":1}\n'),
        ("not_object_array", b"[1]\n"),
        ("not_object_int", b"42\n"),
        ("not_object_null", b"null\n"),
        ("not_object_str", b'"hi"\n'),
        ("not_object_bool", b"true\n"),
        ("invalid_json_syntax", b"{oops\n"),
        ("invalid_json_trailing", b'{"id":"x","expected":1,"a":1,"b":1} extra\n'),
        ("invalid_json_leading_zero", b'{"id":"x","expected":01,"a":1,"b":1}\n'),
        ("invalid_json_plus_sign", b'{"id":"x","expected":+1,"a":1,"b":1}\n'),
        ("invalid_json_trailing_comma", b'{"id":"x","expected":1,"a":1,"b":1,}\n'),
        ("invalid_json_formfeed_line", b"\x0c\n"),
        ("invalid_utf8_fffe", b"\xff\xfe"),
        ("invalid_utf8_mid", b'{"id":"ok","expected":1,"a":1,"b":1}\n\x80\n'),
        ("invalid_nan_expected", b'{"id":"x","expected":NaN,"a":1,"b":1}\n'),
    ]
    return cases


def generate_random_id(rng: random.Random, idx: int) -> str:
    kind = rng.randint(0, 6)
    if kind == 0:
        return f"c{idx}"
    if kind == 1:
        return f"id_{idx}_{rng.randint(0, 9999)}"
    if kind == 2:
        return f'q"{idx}\\t\t\n'
    if kind == 3:
        return f"日本語_{idx}_🧪"
    if kind == 4:
        return f"café_{idx}_\u00e9"
    if kind == 5:
        return f"ctrl_{idx}_\x01\x1f"
    return f"u2028_{idx}_\u2028"


def generate_random_valid_file(rng: random.Random) -> bytes:
    n = rng.choice([0, 1, 2, 3, 5, 7, 11, 17, 30, 60, 120])
    eol = rng.choice(["\n", "\r\n"])
    lines: list[str] = []
    if rng.random() < 0.25:
        lines.append(rng.choice(["", "   ", "\t"]))
    keys_order = ["id", "expected", "a", "b"]
    for i in range(n):
        rng.shuffle(keys_order)
        rec = {
            "id": generate_random_id(rng, i),
            "expected": rng.randint(0, 1),
            "a": rng.choice([0, 1, None]),
            "b": rng.choice([0, 1, None]),
        }
        ordered = {k: rec[k] for k in keys_order}
        pad_l = " " * rng.randint(0, 2)
        pad_r = " " * rng.randint(0, 2)
        ensure_ascii = rng.choice([True, False])
        lines.append(pad_l + json.dumps(ordered, ensure_ascii=ensure_ascii) + pad_r)
        if rng.random() < 0.1:
            lines.append(rng.choice(["", "  \t "]))
    body = eol.join(lines)
    if rng.random() < 0.8:
        body += eol
    return body.encode("utf-8")


def generate_random_invalid_file(rng: random.Random) -> bytes:
    base = generate_random_valid_file(rng).decode("utf-8")
    fault = rng.choice([
        "dup_id",
        "dup_key",
        "extra_key",
        "missing_key",
        "float_expected",
        "float_a",
        "bool_b",
        "large_int",
        "bad_json",
        "bad_utf8",
        "not_obj",
        "empty_id",
    ])
    if fault == "dup_id":
        return (base + '\n{"id":"dup0","expected":1,"a":1,"b":1}\n{"id":"dup0","expected":0,"a":0,"b":0}\n').encode()
    if fault == "dup_key":
        return (base + '\n{"id":"k","id":"k2","expected":1,"a":1,"b":1}\n').encode()
    if fault == "extra_key":
        return (base + '\n{"id":"k","expected":1,"a":1,"b":1,"z":0}\n').encode()
    if fault == "missing_key":
        return (base + '\n{"id":"k","expected":1,"a":1}\n').encode()
    if fault == "float_expected":
        return (base + '\n{"id":"k","expected":1.0,"a":1,"b":1}\n').encode()
    if fault == "float_a":
        return (base + '\n{"id":"k","expected":1,"a":0.0,"b":1}\n').encode()
    if fault == "bool_b":
        return (base + '\n{"id":"k","expected":1,"a":1,"b":true}\n').encode()
    if fault == "large_int":
        return (base + '\n{"id":"k","expected":1,"a":9999999999999999999999999999,"b":1}\n').encode()
    if fault == "bad_json":
        return (base + '\n{"id":"k","expected":1,\n').encode()
    if fault == "bad_utf8":
        return base.encode() + b"\n\xff\xfe\n"
    if fault == "not_obj":
        return (base + "\n[1, 2, 3]\n").encode()
    return (base + '\n{"id":"","expected":1,"a":1,"b":1}\n').encode()


def run_all_parity(seed: int = 20261231, random_count: int = 2500) -> dict[str, Any]:
    assert BLOOD_BIN.exists(), f"Missing Blood binary at {BLOOD_BIN}"
    mismatches: list[str] = []
    strict_mismatches: list[str] = []

    # 1. Deterministic cases
    det_cases = deterministic_cases()
    for name, payload in det_cases:
        # Check exit/stdout/parsed parity first (strict_error_code=False), then strict error JSON
        m_core = assert_parity(name, payload, strict_error_code=False)
        m_strict = assert_parity(name, payload, strict_error_code=True)
        mismatches.extend(m_core)
        for s in m_strict:
            if s not in m_core:
                strict_mismatches.append(s)

    # 2. Golden fixture exact comparison against expected.json
    expected_obj = json.loads((FIXTURES / "expected.json").read_text())
    py_g, bl_g = run_both((FIXTURES / "paired.jsonl").read_bytes())
    if json.loads(py_g.stdout) != expected_obj or json.loads(bl_g.stdout) != expected_obj:
        mismatches.append("[golden_expected_json] mismatch against Atlas_build/fixtures/expected.json")

    # 3. Shuffles
    rng = random.Random(seed)
    shuffle_rows = [
        {"id": generate_random_id(rng, i), "expected": rng.randint(0, 1), "a": rng.choice([0, 1, None]), "b": rng.choice([0, 1, None])}
        for i in range(400)
    ]
    py_ref, bl_ref = run_both(dump(*shuffle_rows))
    ref_obj = json.loads(py_ref.stdout)
    if json.loads(bl_ref.stdout) != ref_obj:
        mismatches.append("[shuffle_base] mismatch")
    for s_idx in range(10):
        rng.shuffle(shuffle_rows)
        payload = dump(*shuffle_rows)
        mismatches.extend(assert_parity(f"shuffle_{s_idx}", payload, strict_error_code=True))
        _, bl_s = run_both(payload)
        if json.loads(bl_s.stdout) != ref_obj:
            mismatches.append(f"[shuffle_{s_idx}] blood score changed after shuffle")

    # 4. Seeded random files (valid + invalid)
    valid_checked = 0
    invalid_checked = 0
    rand_jobs: list[tuple[str, bytes]] = []
    for i in range(random_count):
        if i % 5 == 0:
            rand_jobs.append((f"rand_{i}", generate_random_invalid_file(rng)))
            invalid_checked += 1
        else:
            rand_jobs.append((f"rand_{i}", generate_random_valid_file(rng)))
            valid_checked += 1

    with ThreadPoolExecutor(max_workers=4) as pool:
        for res in pool.map(lambda item: assert_parity(item[0], item[1], strict_error_code=True), rand_jobs):
            mismatches.extend(res)

    return {
        "seed": seed,
        "deterministic_cases": len(det_cases),
        "shuffle_cases": 10,
        "random_valid_cases": valid_checked,
        "random_invalid_cases": invalid_checked,
        "total_cases": len(det_cases) + 10 + valid_checked + invalid_checked,
        "core_mismatches": mismatches,
        "stderr_detail_diffs": strict_mismatches,
    }


EXPECTED_RFC8259_STDERR_DIFFS = {"id_lone_surrogate", "invalid_nan_expected"}


def test_full_parity() -> None:
    report = run_all_parity(seed=20261231, random_count=2500)
    assert report["core_mismatches"] == [], f"Core parity mismatches: {report['core_mismatches'][:10]}"
    unexpected = [
        d for d in report["stderr_detail_diffs"]
        if not any(d.startswith(f"[{name}]") for name in EXPECTED_RFC8259_STDERR_DIFFS)
    ]
    assert unexpected == [], f"Unexpected stderr detail diffs: {unexpected[:10]}"


if __name__ == "__main__":
    report = run_all_parity(seed=20261231, random_count=2500)
    out_path = ROOT / "benchmarks/results/parity_report.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    unexpected = [
        d for d in report["stderr_detail_diffs"]
        if not any(d.startswith(f"[{name}]") for name in EXPECTED_RFC8259_STDERR_DIFFS)
    ]
    if report["core_mismatches"] or unexpected:
        sys.exit(1)
