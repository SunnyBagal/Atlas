import itertools

from submission import find_leaks


def _case(case_id: str, group: str | None, text: str, split: str) -> dict:
    return {"id": case_id, "group": group, "input": text, "split": split}


CHAIN = [
    _case("a", "doc-1", "one", "dev"),
    _case("b", "doc-1", "Same  text", "dev"),
    _case("c", "doc-2", "same text", "dev"),
    _case("d", "doc-2", "four", "holdout"),
]


def test_duplicate_text() -> None:
    cases = [_case("c1", "x", "  What is\tthe TOTAL?\n", "dev"), _case("c2", "y", "what is the total?", "holdout")]
    assert find_leaks(cases) == [["c1", "c2"]], "inputs that differ only in case and whitespace are duplicates"


def test_chain() -> None:
    assert find_leaks(CHAIN) == [["a", "b", "c", "d"]], "a-b share a group, b-c a text, c-d a group: one cluster"


def test_chain_in_any_order() -> None:
    for order in itertools.permutations(CHAIN):
        result = find_leaks(list(order))
        assert result == [["a", "b", "c", "d"]], f"order {[c['id'] for c in order]} gave {result}"


def test_unknown_groups_are_not_linked() -> None:
    cases = [_case("c1", None, "one", "dev"), _case("c2", None, "two", "holdout")]
    assert find_leaks(cases) == [], "an unknown group is not a shared group"
    cases = [_case("c1", None, "same", "dev"), _case("c2", None, "same", "holdout")]
    assert find_leaks(cases) == [["c1", "c2"]], "equal inputs are linked even if the groups are unknown"


def test_group_name_equals_text() -> None:
    cases = [_case("c1", "total", "one", "dev"), _case("c2", "other", "total", "holdout")]
    assert find_leaks(cases) == [], "a group name and an input are different things"


def test_output_order() -> None:
    cases = [
        _case("z", "g2", "1", "dev"), _case("m", "g1", "2", "holdout"), _case("y", "g2", "3", "holdout"),
        _case("b", "g1", "4", "dev"), _case("n", "g1", "5", "calibration"),
    ]
    assert find_leaks(cases) == [["b", "m", "n"], ["y", "z"]], "ids and clusters should be sorted"
