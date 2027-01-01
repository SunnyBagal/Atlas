"""Part B (T-307): Independent adversarial review of FOUNDRY (/build).

Covers:
- Hostile synthetic repositories (symlinks, hard links, .., .git redirects, hooks,
  fsmonitor, filters, huge & binary files, secrets including chunk-boundary secrets,
  odd names, folder swapped mid-scan): nothing outside is read and no program runs.
- Faked evidence, circular dependencies, cut must-haves, shipping with open criteria,
  changes after shipment, locked briefs/accepted ADRs, and duplicate votes (incl. race).
"""

import asyncio
import os
import stat
import subprocess
from pathlib import Path
from uuid import uuid4

from atlas.agents.foundry import repository as repo_fs


def _git(cwd: Path, *args: str, env_extra: dict | None = None) -> str:
    env = {
        "PATH": "/usr/bin:/bin",
        "HOME": str(cwd.parent),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_AUTHOR_NAME": "QA Synthetic",
        "GIT_AUTHOR_EMAIL": "qa@example.invalid",
        "GIT_COMMITTER_NAME": "QA Synthetic",
        "GIT_COMMITTER_EMAIL": "qa@example.invalid",
    }
    if env_extra:
        env.update(env_extra)
    res = subprocess.run(
        ["/usr/bin/git", *args],
        cwd=cwd,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    return res.stdout.strip()


def _init_repo(path: Path) -> str:
    path.mkdir(parents=True, exist_ok=True)
    _git(path, "init", "-b", "main")
    (path / "app.py").write_text("def greet():\n    return 'hello'\n")
    _git(path, "add", "app.py")
    _git(path, "commit", "-m", "initial")
    return _git(path, "rev-parse", "HEAD")


async def _make_product(client, name="Adversarial Product"):
    r = await client.post(
        "build/products", json={"name": name, "outcome": "Ship safely"}
    )
    assert r.status_code == 200, r.text
    return r.json()


# ---------------------------------------------------------------------------
# 1. Hostile repositories: boundary checks, links, .git redirects, no execution
# ---------------------------------------------------------------------------


async def test_hostile_repo_path_rejection_and_gitdir_redirect(
    client, tmp_path, monkeypatch
):
    fake_home = (tmp_path / "home").resolve()
    fake_home.mkdir()
    monkeypatch.setenv("HOME", str(fake_home))

    prod = await _make_product(client)

    # Outside home
    outside = (tmp_path / "outside_repo").resolve()
    _init_repo(outside)

    # Hidden dir inside home
    hidden = fake_home / ".hidden_repo"
    _init_repo(hidden)

    # Symlink inside home pointing to outside repo
    sym_repo = fake_home / "sym_repo"
    sym_repo.symlink_to(outside)

    # Non-git dir inside home
    plain_dir = fake_home / "not_a_repo"
    plain_dir.mkdir()

    # .git redirect file (gitdir: ...)
    redirect_repo = fake_home / "redirect_repo"
    redirect_repo.mkdir()
    (redirect_repo / ".git").write_text(f"gitdir: {outside / '.git'}\n")

    # Good repo for traversal check
    good_repo = fake_home / "good_repo"
    _init_repo(good_repo)

    for bad_path in (
        str(outside),
        str(fake_home),
        str(hidden),
        str(sym_repo),
        str(plain_dir),
        str(redirect_repo),
        f"{good_repo}/../outside_repo",
        "relative/path",
    ):
        r = await client.post(
            "build/repos", json={"product_id": prod["id"], "path": bad_path}
        )
        assert r.status_code == 422, (bad_path, r.status_code, r.text)
        assert r.json()["error"]["code"] == "invalid_repo"


async def test_hostile_repo_no_program_runs_and_nothing_outside_read(
    client, tmp_path, monkeypatch, run_job
):
    fake_home = (tmp_path / "home").resolve()
    fake_home.mkdir()
    monkeypatch.setenv("HOME", str(fake_home))

    outside_secret = (tmp_path / "outside_secret.txt").resolve()
    outside_secret.write_text("TOP_SECRET_OUTSIDE_CONTENT_DO_NOT_READ\n")

    pwn_marker = (tmp_path / "PWNED_MARKER").resolve()
    pwn_script = (tmp_path / "pwn.sh").resolve()
    pwn_script.write_text(f"#!/bin/sh\ntouch '{pwn_marker}'\n")
    pwn_script.chmod(pwn_script.stat().st_mode | stat.S_IXUSR)

    repo = fake_home / "hostile_repo"
    head_sha = _init_repo(repo)

    # Tracked symlink pointing outside
    (repo / "link_out.txt").symlink_to(outside_secret)

    # Tracked file that will become a hard link to outside_secret
    (repo / "hardlink.py").write_text("placeholder\n")

    # Huge file (> 1 MiB)
    (repo / "huge.txt").write_text("x" * ((1 << 20) + 1024))

    # Binary files (NUL byte + invalid UTF-8)
    (repo / "bin_nul.dat").write_bytes(b"hello\x00world")
    (repo / "bin_utf8.txt").write_bytes(b"\xff\xfe\xfd\x80")

    # Secrets: filename patterns + inline secret + secret crossing 16384-byte chunk boundary
    fake_key = "sk-proj-" + "aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7b"
    (repo / ".env").write_text("DB_PASS=secret123\n")
    (repo / "prod.env").write_text("API=1\n")
    (repo / "config").mkdir()
    (repo / "config" / "local.env").write_text("LOCAL=1\n")
    (repo / "id_rsa").write_text("private\n")
    (repo / "credentials.json").write_text('{"token":"abc"}\n')
    (repo / "secret_inline.py").write_text(f"KEY = '{fake_key}'\n")
    (repo / "secret_boundary.py").write_text(("a" * 16375) + " " + fake_key + "\n")
    (repo / "sub").mkdir()
    (repo / "sub" / "nested.py").write_text("VAL = 1\n")

    # Odd filenames (spaces, unicode, leading dash, shell metacharacters, newline)
    pwn_shell_marker = (tmp_path / "PWNED_SHELL").resolve()
    odd_files = [
        "space file.py",
        "café.py",
        "-rf.py",
        f"semi;touch {pwn_shell_marker.name}.py",
        "quote'name.py",
    ]
    for name in odd_files:
        (repo / name).write_text("x = 1\n")
    # Non-printable newline in filename
    newline_name = "bad\nname.py"
    (repo / newline_name).write_text("x = 2\n")

    _git(repo, "add", "-A")
    _git(repo, "commit", "-m", "add hostile fixtures")
    second_sha = _git(repo, "rev-parse", "HEAD")

    # Replace tracked hardlink.py with an actual hard link to outside_secret (st_nlink == 2)
    (repo / "hardlink.py").unlink()
    os.link(outside_secret, repo / "hardlink.py")

    # Plant hostile git config, attributes, and executable hooks AFTER commit!
    hooks_dir = repo / ".git" / "hooks"
    hooks_dir.mkdir(exist_ok=True)
    for hook_name in ("pre-commit", "post-checkout", "fsmonitor-watchman"):
        h = hooks_dir / hook_name
        h.write_text(f"#!/bin/sh\ntouch '{pwn_marker}'\n")
        h.chmod(h.stat().st_mode | stat.S_IXUSR)

    (repo / ".gitattributes").write_text("* filter=evil diff=evil\n")
    with (repo / ".git" / "config").open("a") as cfg:
        cfg.write(
            f"""
[core]
    fsmonitor = {pwn_script}
    hooksPath = {hooks_dir}
    pager = {pwn_script}
    sshCommand = {pwn_script}
    attributesFile = {repo / ".gitattributes"}
[diff]
    external = {pwn_script}
[filter "evil"]
    clean = {pwn_script}
    smudge = {pwn_script}
[credential]
    helper = !{pwn_script}
"""
        )

    prod = await _make_product(client, "Hostile Repo Product")
    conn = await client.post(
        "build/repos", json={"product_id": prod["id"], "path": str(repo)}
    )
    assert conn.status_code == 200, conn.text
    repo_id = conn.json()["id"]

    scan_resp = await client.post(f"build/repos/{repo_id}/scan")
    assert scan_resp.status_code == 202, scan_resp.text
    await run_job(client, scan_resp.json()["run"]["id"], expected="succeeded")

    # NO hostile program may have run!
    assert not pwn_marker.exists(), "Hostile git hook/fsmonitor/filter/diff executed!"
    assert not pwn_shell_marker.exists(), "Shell metacharacter filename executed!"

    repo_info = (await client.get(f"build/repos/{repo_id}")).json()
    assert repo_info["head"] == second_sha
    assert repo_info["skipped"]["secret"] >= 7
    assert repo_info["skipped"]["too_large"] >= 1
    assert repo_info["skipped"]["binary"] >= 2
    assert repo_info["skipped"]["outside"] >= 3  # symlink + hardlink + newline filename

    indexed = {
        f["path"]
        for f in (await client.get(f"build/repos/{repo_id}/files?limit=100")).json()[
            "items"
        ]
    }
    assert "app.py" in indexed
    assert "space file.py" in indexed
    assert "café.py" in indexed
    assert "-rf.py" in indexed
    for forbidden in (
        "link_out.txt",
        "hardlink.py",
        "huge.txt",
        "bin_nul.dat",
        "bin_utf8.txt",
        ".env",
        "prod.env",
        "config/local.env",
        "id_rsa",
        "credentials.json",
        "secret_inline.py",
        "secret_boundary.py",
        newline_name,
    ):
        assert forbidden not in indexed, f"{forbidden} must NOT be indexed!"

    # Post-scan symlink swap on tracked nested file & parent directory -> NEVER reads outside_secret
    assert "sub/nested.py" in indexed
    (repo / "sub" / "nested.py").unlink()
    (repo / "sub" / "nested.py").symlink_to(outside_secret)
    swap_file = await client.get(
        f"build/repos/{repo_id}/file", params={"path": "sub/nested.py"}
    )
    assert swap_file.status_code == 404
    assert "TOP_SECRET_OUTSIDE" not in swap_file.text

    # Swap tracked file to hardlink -> also refused
    (repo / "sub" / "nested.py").unlink()
    os.link(outside_secret, repo / "sub" / "nested.py")
    swap_hl = await client.get(
        f"build/repos/{repo_id}/file", params={"path": "sub/nested.py"}
    )
    assert swap_hl.status_code == 404
    assert "TOP_SECRET_OUTSIDE" not in swap_hl.text

    # Restore nested.py and verify symlinked .gitignore in root fails safely without leaking outside content
    (repo / "sub" / "nested.py").unlink()
    (repo / "sub" / "nested.py").write_text("VAL = 1\n")
    (repo / ".gitignore").symlink_to(outside_secret)
    r_gi = await client.get(f"build/repos/{repo_id}/file", params={"path": "app.py"})
    assert r_gi.status_code == 409
    assert "TOP_SECRET_OUTSIDE" not in r_gi.text
    (repo / ".gitignore").unlink()

    # Traversal and blocked file reads via GET /file
    for bad in (
        "../outside_secret.txt",
        "config/../../outside_secret.txt",
        ".git/config",
        ".env",
        "prod.env",
        "id_rsa",
    ):
        r = await client.get(f"build/repos/{repo_id}/file", params={"path": bad})
        assert r.status_code == 403, (bad, r.status_code, r.text)
    for excluded_file in (
        "link_out.txt",
        "hardlink.py",
        "huge.txt",
        "secret_inline.py",
        "secret_boundary.py",
    ):
        r = await client.get(
            f"build/repos/{repo_id}/file", params={"path": excluded_file}
        )
        assert r.status_code in (403, 404), (excluded_file, r.status_code)

    # Reading clean file works, and commit check works without executing git hooks
    clean = await client.get(f"build/repos/{repo_id}/file", params={"path": "app.py"})
    assert clean.status_code == 200
    assert clean.json()["changed_since_index"] is False
    assert not pwn_marker.exists()

    # Check real commit vs fake commit against repo (loose objects, no pack)
    task = (
        await client.post(
            "build/work",
            json={
                "product_id": prod["id"],
                "title": "Verify commits",
                "criteria": [{"text": "Commit exists", "kind": "test"}],
            },
        )
    ).json()
    cid = task["criteria"][0]["id"]
    ev_real = await client.post(
        "build/evidence",
        json={
            "work_item_id": task["id"],
            "criterion_ids": [cid],
            "kind": "commit",
            "title": "Real commit",
            "commit": head_sha,
            "result": "passed",
        },
    )
    assert ev_real.status_code == 200
    assert ev_real.json()["known"] is True

    ev_fake = await client.post(
        "build/evidence",
        json={
            "work_item_id": task["id"],
            "criterion_ids": [cid],
            "kind": "commit",
            "title": "Fake commit",
            "commit": "a" * 40,
            "result": "passed",
        },
    )
    assert ev_fake.status_code == 200
    assert ev_fake.json()["known"] is False
    assert not pwn_marker.exists()


async def test_hostile_repo_folder_swapped_during_scan(
    client, tmp_path, monkeypatch, run_job
):
    fake_home = (tmp_path / "home").resolve()
    fake_home.mkdir()
    monkeypatch.setenv("HOME", str(fake_home))

    repo = fake_home / "swap_target"
    _init_repo(repo)

    evil = fake_home / "swap_evil"
    _init_repo(evil)
    (evil / "evil_file.py").write_text("EVIL = True\n")
    _git(evil, "add", "evil_file.py")
    _git(evil, "commit", "-m", "evil commit")

    prod = await _make_product(client, "Swap Product")
    repo_id = (
        await client.post(
            "build/repos", json={"product_id": prod["id"], "path": str(repo)}
        )
    ).json()["id"]

    # First clean scan succeeds and indexes app.py
    s1 = await client.post(f"build/repos/{repo_id}/scan")
    assert s1.status_code == 202
    await run_job(client, s1.json()["run"]["id"], expected="succeeded")
    files_before = [
        f["path"]
        for f in (await client.get(f"build/repos/{repo_id}/files")).json()["items"]
    ]
    assert files_before == ["app.py"]

    # Monkeypatch catalog() to swap the directory mid-scan!
    orig_catalog = repo_fs.catalog
    swapped = False

    def swap_mid_scan(work, git):
        nonlocal swapped
        cat = orig_catalog(work, git)
        if not swapped:
            swapped = True
            backup = fake_home / "swap_old"
            repo.rename(backup)
            evil.rename(repo)
        return cat

    monkeypatch.setattr(repo_fs, "catalog", swap_mid_scan)
    s2 = await client.post(f"build/repos/{repo_id}/scan")
    assert s2.status_code == 202
    await run_job(client, s2.json()["run"]["id"], expected="failed")

    # Previous good index is preserved, evil_file.py is NOT published, last_error is safe plain text
    info = (await client.get(f"build/repos/{repo_id}")).json()
    assert info["last_error"] is not None
    assert "evil" not in info["last_error"].lower()
    files_after = [
        f["path"]
        for f in (await client.get(f"build/repos/{repo_id}/files")).json()["items"]
    ]
    assert files_after == ["app.py"]
    assert "evil_file.py" not in files_after


# ---------------------------------------------------------------------------
# 2. Faked evidence, circular dependencies, cut must-haves
# ---------------------------------------------------------------------------


async def test_faked_evidence_and_circular_dependencies(client):
    prod = await _make_product(client, "Evidence & Cycle Product")
    pid = prod["id"]

    # Cannot forge criterion state or evidence_id on create or patch
    forge_create = await client.post(
        "build/work",
        json={
            "product_id": pid,
            "title": "Forged task",
            "status": "done",
            "criteria": [
                {
                    "text": "Passes",
                    "kind": "test",
                    "state": "passed",
                    "evidence_id": str(uuid4()),
                }
            ],
        },
    )
    assert forge_create.status_code == 422

    # Create valid task with 1 criterion; cannot mark done without evidence
    t1 = (
        await client.post(
            "build/work",
            json={
                "product_id": pid,
                "title": "Task A",
                "criteria": [{"text": "Unit test passes", "kind": "test"}],
            },
        )
    ).json()
    c1 = t1["criteria"][0]["id"]
    assert (
        await client.patch(
            f"build/work/{t1['id']}", json={"version": t1["version"], "status": "done"}
        )
    ).status_code == 422

    # Task with 0 criteria cannot even become 'ready' or 'done'
    t0 = (
        await client.post(
            "build/work", json={"product_id": pid, "title": "Empty criteria"}
        )
    ).json()
    assert (
        await client.patch(
            f"build/work/{t0['id']}", json={"version": t0["version"], "status": "ready"}
        )
    ).status_code == 422
    assert (
        await client.patch(
            f"build/work/{t0['id']}", json={"version": t0["version"], "status": "done"}
        )
    ).status_code == 422

    # Failed evidence cannot satisfy done; cross-task criterion rejected; bad URL rejected
    t2 = (
        await client.post(
            "build/work",
            json={
                "product_id": pid,
                "title": "Task B",
                "criteria": [{"text": "B test passes", "kind": "test"}],
            },
        )
    ).json()
    c2 = t2["criteria"][0]["id"]
    assert (
        await client.post(
            "build/evidence",
            json={
                "work_item_id": t1["id"],
                "criterion_ids": [c2],
                "kind": "owner",
                "title": "Wrong task criterion",
                "result": "passed",
            },
        )
    ).status_code == 422
    assert (
        await client.post(
            "build/evidence",
            json={
                "work_item_id": t1["id"],
                "criterion_ids": [c1],
                "kind": "link",
                "title": "Bad URL",
                "url": "javascript:alert(1)",
                "result": "passed",
            },
        )
    ).status_code == 422
    assert (
        await client.post(
            "build/evidence",
            json={
                "work_item_id": t1["id"],
                "criterion_ids": [c1],
                "kind": "test_output",
                "title": "Empty output",
                "text": "   ",
                "result": "passed",
            },
        )
    ).status_code == 422

    # Oversized test_output (> 64KB) with secret -> truncated & masked
    fake_secret = "sk-proj-" + "aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7b"
    ev_big = await client.post(
        "build/evidence",
        json={
            "work_item_id": t1["id"],
            "criterion_ids": [c1],
            "kind": "test_output",
            "title": f"Output with {fake_secret}",
            "text": f"Secret: {fake_secret}\n" + ("ok\n" * 30000),
            "result": "passed",
        },
    )
    assert ev_big.status_code == 200
    ev_body = ev_big.json()
    assert ev_body["truncated"] is True
    assert fake_secret not in (ev_body["text"] or "")
    assert fake_secret not in ev_body["title"]

    # Mark t1 done, then edit criterion text -> resets criterion to open & reopens task to review!
    t1 = (await client.get(f"build/work/{t1['id']}")).json()
    t1 = (
        await client.patch(
            f"build/work/{t1['id']}", json={"version": t1["version"], "status": "done"}
        )
    ).json()
    assert t1["status"] == "done"

    # Cannot delete task that has evidence
    assert (await client.delete(f"build/work/{t1['id']}")).status_code == 409

    # Editing criterion text clears pass state and drops task from done to review
    t1_re = (
        await client.patch(
            f"build/work/{t1['id']}",
            json={
                "version": t1["version"],
                "criteria": [
                    {"id": c1, "text": "Stronger unit test passes", "kind": "test"}
                ],
            },
        )
    ).json()
    assert t1_re["status"] == "review"
    assert t1_re["criteria"][0]["state"] == "open"
    assert t1_re["criteria"][0]["evidence_id"] is None

    # Circular dependencies: self, 2-cycle, 3-cycle
    t3 = (
        await client.post("build/work", json={"product_id": pid, "title": "Task C"})
    ).json()
    # Self cycle
    r_self = await client.patch(
        f"build/work/{t2['id']}",
        json={"version": t2["version"], "depends_on": [t2["id"]]},
    )
    assert (
        r_self.status_code == 409
        and r_self.json()["error"]["code"] == "dependency_cycle"
    )

    # t2 -> t3
    t2 = (
        await client.patch(
            f"build/work/{t2['id']}",
            json={"version": t2["version"], "depends_on": [t3["id"]]},
        )
    ).json()
    # 2-cycle: t3 -> t2
    r_2 = await client.patch(
        f"build/work/{t3['id']}",
        json={"version": t3["version"], "depends_on": [t2["id"]]},
    )
    assert r_2.status_code == 409 and r_2.json()["error"]["code"] == "dependency_cycle"

    # 3-cycle: t1 -> t2 -> t3 -> t1
    t1_re = (
        await client.patch(
            f"build/work/{t1_re['id']}",
            json={"version": t1_re["version"], "depends_on": [t2["id"]]},
        )
    ).json()
    r_3 = await client.patch(
        f"build/work/{t3['id']}",
        json={"version": t3["version"], "depends_on": [t1_re["id"]]},
    )
    assert r_3.status_code == 409 and r_3.json()["error"]["code"] == "dependency_cycle"

    # Deleting or cutting t3 while t2 depends on it -> 409 has_dependents
    r_del = await client.delete(f"build/work/{t3['id']}")
    assert (
        r_del.status_code == 409 and r_del.json()["error"]["code"] == "has_dependents"
    )
    r_cut = await client.patch(
        f"build/work/{t3['id']}", json={"version": t3["version"], "status": "cut"}
    )
    assert (
        r_cut.status_code == 409 and r_cut.json()["error"]["code"] == "has_dependents"
    )


async def test_cut_must_haves_and_atomic_reduce(client):
    prod = await _make_product(client, "Scope Product")
    pid = prod["id"]
    brief = (await client.get(f"build/products/{pid}/brief")).json()
    await client.put(
        f"build/products/{pid}/brief",
        json={
            "version": brief["version"],
            "problem": "Need scope control",
            "audience": "Owner",
            "measure": "Ship on time",
            "must": ["Core login"],
            "later": ["Dark theme"],
        },
    )
    ms = (
        await client.post(
            f"build/products/{pid}/milestones",
            json={"title": "MVP", "hours_available": 10.0, "status": "active"},
        )
    ).json()
    must_item = (
        await client.post(
            "build/work",
            json={
                "product_id": pid,
                "milestone_id": ms["id"],
                "title": "Core login",
                "priority": 1,
                "estimate": {"low_hours": 4.0, "high_hours": 6.0},
            },
        )
    ).json()
    opt_item = (
        await client.post(
            "build/work",
            json={
                "product_id": pid,
                "milestone_id": ms["id"],
                "title": "Dark theme",
                "priority": 3,
                "estimate": {"low_hours": 3.0, "high_hours": 6.0},
            },
        )
    ).json()

    # With hours=10, cutting Dark theme (6h) leaves Core login (6h <= 10h): must-have is NOT cut
    prop1 = (
        await client.post(f"build/milestones/{ms['id']}/reduce", json={"hours": 10.0})
    ).json()
    assert [c["item_id"] for c in prop1["cuts"]] == [opt_item["id"]]
    assert prop1["cuts"][0]["must"] is False

    # With hours=4 (< 6h must-have), cutting must-have MUST explicitly set must=True and warn!
    prop2 = (
        await client.post(f"build/milestones/{ms['id']}/reduce", json={"hours": 4.0})
    ).json()
    must_cut = next(c for c in prop2["cuts"] if c["item_id"] == must_item["id"])
    assert must_cut["must"] is True
    assert "must-have" in must_cut["reason"].lower()

    # Atomic reduce/apply rollback: one valid version + one stale version -> 409, NEITHER cut
    bad_apply = await client.post(
        f"build/milestones/{ms['id']}/reduce/apply",
        json={
            "items": [
                {"id": opt_item["id"], "version": opt_item["version"]},
                {"id": must_item["id"], "version": must_item["version"] + 99},
            ]
        },
    )
    assert bad_apply.status_code == 409
    assert (await client.get(f"build/work/{opt_item['id']}")).json()[
        "status"
    ] == "backlog"


# ---------------------------------------------------------------------------
# 3. Shipping with open criteria, changes after shipment, locked brief, ADRs, duplicate votes
# ---------------------------------------------------------------------------


async def test_shipping_blockers_post_shipment_immutability_and_duplicate_votes(
    client, run_job
):
    prod = await _make_product(client, "Ship & Vote Product")
    pid = prod["id"]

    # Brief locking: cannot unlock and edit a locked field in one call
    brief = (await client.get(f"build/products/{pid}/brief")).json()
    brief = (
        await client.put(
            f"build/products/{pid}/brief",
            json={
                "version": brief["version"],
                "problem": "Locked problem statement",
                "locked": ["problem"],
            },
        )
    ).json()
    assert (
        await client.put(
            f"build/products/{pid}/brief",
            json={
                "version": brief["version"],
                "problem": "Changed while unlocking",
                "locked": [],
            },
        )
    ).status_code == 409

    # Accepted ADR cannot be edited directly; must supersede
    adr1 = (
        await client.post(
            "build/adrs",
            json={
                "product_id": pid,
                "title": "Store choice",
                "choice": "PostgreSQL",
                "reason": "ACID",
                "status": "accepted",
            },
        )
    ).json()
    assert (
        await client.patch(
            f"build/adrs/{adr1['id']}",
            json={"version": adr1["version"], "choice": "SQLite"},
        )
    ).status_code == 409

    # Duplicate votes on suggestions (sequential AND concurrent)
    sug_resp = await client.post(
        f"build/products/{pid}/suggest", json={"part": "slices"}
    )
    assert sug_resp.status_code == 202
    sug_id = sug_resp.json()["suggestion"]["id"]
    await run_job(client, sug_resp.json()["run"]["id"], expected="succeeded")
    sug = (await client.get(f"build/suggestions/{sug_id}")).json()
    item0 = sug["items"][0]["id"]
    item1 = sug["items"][1]["id"]

    # Sequential duplicate vote -> 409
    v1 = await client.post(
        f"build/suggestions/{sug_id}/items/{item0}", json={"decision": "reject"}
    )
    assert v1.status_code == 200
    v2 = await client.post(
        f"build/suggestions/{sug_id}/items/{item0}", json={"decision": "accept"}
    )
    assert v2.status_code == 409

    # Concurrent duplicate vote -> exactly one 200, one 409
    c_a, c_b = await asyncio.gather(
        client.post(
            f"build/suggestions/{sug_id}/items/{item1}", json={"decision": "accept"}
        ),
        client.post(
            f"build/suggestions/{sug_id}/items/{item1}", json={"decision": "accept"}
        ),
    )
    assert sorted([c_a.status_code, c_b.status_code]) == [200, 409]

    # Shipping with open criteria / empty release / owner open checklist
    ms = (
        await client.post(
            f"build/products/{pid}/milestones",
            json={"title": "Release 1", "status": "active"},
        )
    ).json()
    rel = (
        await client.post(
            f"build/products/{pid}/releases",
            json={
                "name": "v0.1.0",
                "milestone_id": ms["id"],
                "checklist": [{"text": "Owner sign-off", "state": "open"}],
            },
        )
    ).json()
    assert rel["ready"] is False
    assert (await client.post(f"build/releases/{rel['id']}/ship")).status_code == 409

    # Cannot share unshipped release to signal or vector
    for target in ("signal", "vector"):
        r = await client.post(
            f"build/releases/{rel['id']}/share",
            json={"to": target, "note": "too early"},
        )
        assert r.status_code == 409 and r.json()["error"]["code"] == "not_shipped"

    # Add task with open criterion -> still cannot ship
    task = (
        await client.post(
            "build/work",
            json={
                "product_id": pid,
                "milestone_id": ms["id"],
                "title": "Shipped feature",
                "criteria": [{"text": "Integration passes", "kind": "test"}],
            },
        )
    ).json()
    cid = task["criteria"][0]["id"]
    assert (await client.post(f"build/releases/{rel['id']}/ship")).status_code == 409

    # Cannot forge criterion UUID into release owner checklist
    assert (
        await client.patch(
            f"build/releases/{rel['id']}",
            json={
                "version": rel["version"],
                "checklist": [{"id": cid, "text": "Forged", "state": "ok"}],
            },
        )
    ).status_code == 422

    # Pass criterion with evidence, mark task done, still blocked by open owner checklist item
    await client.post(
        "build/evidence",
        json={
            "work_item_id": task["id"],
            "criterion_ids": [cid],
            "kind": "owner",
            "title": "Verified",
            "result": "passed",
        },
    )
    task = (await client.get(f"build/work/{task['id']}")).json()
    task = (
        await client.patch(
            f"build/work/{task['id']}",
            json={"version": task["version"], "status": "done"},
        )
    ).json()
    assert (await client.post(f"build/releases/{rel['id']}/ship")).status_code == 409

    # Mark owner checklist item ok -> NOW ship succeeds!
    owner_chk_id = next(c["id"] for c in rel["checklist"] if c["source"] == "owner")
    rel = (
        await client.patch(
            f"build/releases/{rel['id']}",
            json={
                "version": rel["version"],
                "checklist": [
                    {"id": owner_chk_id, "text": "Owner sign-off", "state": "ok"}
                ],
            },
        )
    ).json()
    assert rel["ready"] is True
    shipped = (await client.post(f"build/releases/{rel['id']}/ship")).json()
    assert shipped["shipped_on"] is not None
    frozen_checklist = shipped["checklist"]

    # Changes AFTER shipment:
    # 1. PATCH shipped release -> 409
    assert (
        await client.patch(
            f"build/releases/{shipped['id']}",
            json={"version": shipped["version"], "name": "v0.1.0-mutated"},
        )
    ).status_code == 409

    # 2. Add a new open task to the SAME milestone + attach failed evidence to shipped task
    late_task = (
        await client.post(
            "build/work",
            json={
                "product_id": pid,
                "milestone_id": ms["id"],
                "title": "LATE_UNSHIPPED_TASK_MARKER",
                "criteria": [{"text": "Not done yet", "kind": "test"}],
            },
        )
    ).json()
    assert late_task["status"] == "backlog"
    await client.post(
        "build/evidence",
        json={
            "work_item_id": task["id"],
            "criterion_ids": [cid],
            "kind": "owner",
            "title": "Post-ship regression",
            "result": "failed",
        },
    )

    # Shipped release stays shipped with identical frozen checklist
    rels = (await client.get(f"build/products/{pid}/releases")).json()["items"]
    shipped_now = next(r for r in rels if r["id"] == shipped["id"])
    assert shipped_now["shipped_on"] == shipped["shipped_on"]
    assert shipped_now["checklist"] == frozen_checklist

    # Sharing shipped release to SIGNAL includes ONLY the frozen shipped work, NOT late_task!
    handoff = (
        await client.post(
            f"build/releases/{shipped['id']}/share",
            json={"to": "signal", "note": "Announce v0.1.0"},
        )
    ).json()
    art_content = (
        await client.get(f"artifacts/{handoff['artifact_ids'][0]}/content")
    ).text
    assert "Shipped feature" in art_content
    assert "LATE_UNSHIPPED_TASK_MARKER" not in art_content
