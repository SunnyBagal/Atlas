"""Read the stored gate and original grades without scoring a second time."""

from atlas.agents.prism.shared import line


def measurement(value, unit="") -> str:
    return "not measured" if value is None else f"{value}{unit}"


def markdown(result: dict, spec: dict, run: dict, worse: list[dict]) -> str:
    gate = result["gate"]
    counts = result["counts"]
    data = result["dataset"]
    scorer = result["scorer"]
    manifest = run["manifest"]
    lines = [
        f"# {line(spec['name'])}",
        "",
        f"**Question** — {line(spec['decision']) or 'not specified'}",
        "",
        f"**Decision** — {line(gate['decision'])}",
        "",
        *(f"- {line(reason)}" for reason in gate["reasons"]),
        "",
        "## Results by version",
        "",
    ]
    if result.get("adjudicated_counts") is not None:
        lines.extend(
            [
                "The gate and counts below use the original grades, before manual overrides.",
                "",
            ]
        )
    a, b = (result["variants"][key] for key in ("a", "b"))
    lines.extend(
        [
            f"| Measure | A · {line(a['label'])} | B · {line(b['label'])} |",
            "| --- | ---: | ---: |",
        ]
    )
    for key, label in (
        ("passes", "Passed"),
        ("eligible", "Eligible"),
        ("attempted", "Attempted"),
        ("valid", "Valid answers"),
        ("failed", "Errors"),
        ("timeout", "Timeouts"),
        ("missing", "Missing"),
        ("excluded", "Awaiting a reference"),
        ("pass_rate", "Pass rate among eligible cases"),
        ("conditional_pass_rate", "Pass rate among valid answers"),
        ("cost_usd", "Cost (USD)"),
    ):
        lines.append(f"| {label} | {measurement(a[key])} | {measurement(b[key])} |")
    for key, name in (("p50", "Median"), ("p95", "95th percentile")):
        times = [measurement((v["latency_ms"] or {}).get(key)) for v in (a, b)]
        lines.append(f"| {name} latency (ms) | {times[0]} | {times[1]} |")

    lines.extend(
        [
            "",
            "## Paired difference",
            "",
            (
                f"Matched pairs — {result['matched']} of {result['eligible']} eligible. "
                f"Unmatched — {counts['unmatched']}."
            ),
            "",
            (
                f"Both passed — {counts['both_pass']}. Both failed — {counts['both_fail']}. "
                f"Improved — {counts['improved']}. Regressed — {counts['regressed']}."
            ),
            "",
            f"**Pass rate on matched cases (B minus A)** — {measurement(result['matched_delta_pp'], ' percentage points')}",
            "",
        ]
    )
    if interval := result["delta_ci"]:
        lines.extend(
            [
                f"**Interval** — {interval['low']} to {interval['high']} percentage points.",
                "",
                (
                    f"{line(interval['method'])} using {interval['groups']} groups, "
                    f"{interval['resamples']} resamples and seed {interval['seed']}."
                ),
            ]
        )
    else:
        lines.append(
            f"**Interval** — not measured. {line(result['ci_unavailable_reason'] or '')}"
        )
    lines.extend(
        [
            "",
            "## Cases that got worse",
            "",
            f"- A passed and B failed — {counts['regressed']}",
            f"- A passed and B returned no valid answer — {result['candidate_lost']}",
            "",
        ]
    )
    for row in worse:
        outcome = (
            "regressed"
            if row["transition"] == "regressed"
            else f"lost answer ({line(row['b_status'] or 'missing')})"
        )
        lines.append(f"- Case {line(row['case_id'])} — {outcome}")

    limit = spec["max_regressions"]
    critical = ", ".join(map(line, spec["critical_case_ids"]))
    splits = ", ".join(map(line, dict.fromkeys([*manifest["splits"], "unassigned"])))
    lines.extend(
        [
            "",
            "## Locked decision rule",
            "",
            line(spec["decision_rule"]) or "No written rule.",
            "",
            f"- Minimum matched cases — {spec['min_matched']}",
            f"- Maximum regressions including lost answers — {limit if limit is not None else 'no limit set'}",
            f"- Acceptable drop — {spec['acceptable_drop_pp']} percentage points",
            f"- Critical cases — {critical or 'none specified'}",
            "",
            "## Data and replay",
            "",
            f"- Dataset — {line(data['name'])}, version {data['version']} ({manifest['dataset_version_id']})",
            f"- SHA-256 — {data['sha256']}",
            f"- Splits — {splits}",
            f"- Contract — revision {spec['revision']} ({spec['id']})",
            f"- Scorer — {line(scorer['engine'])}, version {line(scorer['version'])}",
            f"- Configuration hash — {result['configuration_hash']}",
            "",
            (
                "To replay the saved comparison with the same contract, data and version settings, "
                f"send `POST /api/runs/{run['run_id']}/retry`."
            ),
        ]
    )
    return "\n".join(lines) + "\n"
