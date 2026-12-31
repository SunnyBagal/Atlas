from submission import find_leaks


def _case(case_id: str, group: str | None, text: str, split: str) -> dict:
    return {"id": case_id, "group": group, "input": text, "split": split}


def test_shared_group() -> None:
    cases = [
        _case("c1", "doc-1", "What is the total?", "dev"),
        _case("c2", "doc-1", "Who sent it?", "holdout"),
        _case("c3", "doc-2", "When is it due?", "holdout"),
    ]
    result = find_leaks(cases)
    assert result == [["c1", "c2"]], f"doc-1 is in dev and in holdout, expected [['c1', 'c2']], got {result}"


def test_clean_split() -> None:
    cases = [
        _case("c1", "doc-1", "first", "dev"),
        _case("c2", "doc-1", "second", "dev"),
        _case("c3", "doc-2", "third", "holdout"),
    ]
    assert find_leaks(cases) == [], "related cases in the same split are not a leak"
