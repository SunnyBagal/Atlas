from submission import outcome_report


def _cases(n: int, excluded: tuple[int, ...] = ()) -> list[dict]:
    return [{"id": str(i), "excluded": i in excluded} for i in range(n)]


def _raises(cases: list[dict], records: list[dict]) -> bool:
    try:
        outcome_report(cases, records)
    except ValueError:
        return True
    return False


def test_ledger_balances() -> None:
    cases = _cases(97, excluded=tuple(range(0, 97, 13)))
    records = []
    for i in range(97):
        if i % 7 == 3:
            continue
        status = "timeout" if i % 5 == 0 else "error" if i % 11 == 0 else "ok"
        records.append({"id": str(i), "status": status, "passed": (i % 3 != 0) if status == "ok" else None})
    r = outcome_report(cases, records)
    assert r["eligible"] + r["excluded"] == 97, "eligible + excluded should cover the dataset"
    assert r["attempted"] + r["missing"] == r["eligible"], "attempted + missing should equal eligible"
    assert r["valid"] + r["failed"] + r["timeout"] == r["attempted"], "statuses should add up to attempted"
    live = {str(i) for i in range(97) if i % 13}
    passes = sum(1 for x in records if x["id"] in live and x["passed"])
    assert r["passes"] == passes, f"expected {passes} passes, got {r['passes']}"
    assert abs(r["pass_rate"] - passes / len(live)) < 1e-12, "pass_rate should be passes / eligible"


def test_no_eligible_cases() -> None:
    r = outcome_report(_cases(2, excluded=(0, 1)), [])
    assert r["pass_rate"] is None and r["conditional_pass_rate"] is None, "no eligible cases: both rates are unavailable"
    assert outcome_report([], [])["pass_rate"] is None, "an empty dataset has no pass rate"


def test_nothing_valid() -> None:
    r = outcome_report(_cases(3), [{"id": "0", "status": "timeout", "passed": None}])
    assert r["pass_rate"] == 0.0 and r["pass_rate"] is not None, "0 passes of 3 eligible cases is a real 0.0"
    assert r["conditional_pass_rate"] is None, "no valid output: the conditional rate is unavailable"


def test_timeout_marked_passed() -> None:
    records = [{"id": "0", "status": "timeout", "passed": True}, {"id": "1", "status": "error", "passed": True}]
    assert outcome_report(_cases(2), records)["passes"] == 0, "only a valid case can pass"


def test_excluded_records_are_ignored() -> None:
    records = [{"id": "0", "status": "ok", "passed": True}, {"id": "1", "status": "ok", "passed": False}]
    r = outcome_report(_cases(2, excluded=(0,)), records)
    got = (r["eligible"], r["excluded"], r["attempted"], r["valid"], r["passes"], r["pass_rate"])
    assert got == (1, 1, 1, 1, 0, 0.0), "the record of an excluded case leaked into the counts"


def test_bad_records_raise() -> None:
    ok = {"id": "0", "status": "ok", "passed": True}
    assert _raises(_cases(1), [{**ok, "id": "nope"}]), "a record for an unknown case should raise"
    assert _raises(_cases(1), [ok, {**ok, "passed": False}]), "two records for one case should raise"
    assert _raises(_cases(1), [{**ok, "status": "done"}]), "an unknown status should raise"
    excluded = _cases(1, excluded=(0,))
    assert _raises(excluded, [ok, ok]), "two records for one case should raise, also if the case is excluded"
    assert _raises(excluded, [{**ok, "status": "done"}]), "an unknown status should raise, also if the case is excluded"


def test_valid_without_grade() -> None:
    r = outcome_report(_cases(2), [{"id": "0", "status": "ok", "passed": None}])
    assert (r["valid"], r["passes"]) == (1, 0), "an ok record with passed = None is valid and not a pass"
