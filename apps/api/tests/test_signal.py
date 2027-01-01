"""SIGNAL through the API on a real database. All records here are synthetic."""

import asyncio
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from atlas.agents.signal import demo, generate
from atlas.agents.signal.plugin import PLUGIN
from atlas.core import assist, discovery
from atlas.core.db import encode, engine, execute, one, rows
from atlas.core.jobs import claim
from atlas.core.models import Usage
from atlas.core.records import artifact
from atlas.worker import process

KEY = "sk-" + "a1B2c3D4" * 4
MARK = "Zanzibar"
NOTE = "The parser failed on long files. We tested 40 files. Accuracy rose from 70% to 90%."
TODAY = datetime.now(UTC).astimezone(ZoneInfo("Asia/Kolkata")).date()


@pytest.fixture(autouse=True)
def no_ollama(monkeypatch):
    async def offline():
        return None, set(), False

    monkeypatch.setattr(discovery, "inventory", offline)


async def ok(response, status=200):
    result = await response
    assert result.status_code == status, result.text
    return result.json() if result.content else None


async def fails(response, status, code=None):
    result = await response
    assert result.status_code == status, result.text
    error = result.json()["error"]
    if code:
        assert error["code"] == code, error
    return error


async def work():
    async with engine.begin() as db:
        job = await claim(db)
    await process(job)
    async with engine.connect() as db:
        return await one(
            db, "select status,result,error from core.runs where id=:i", i=job["run_id"]
        )


async def shared(
    client,
    text="40 files, 90% accuracy",
    to="signal",
    decision="approve",
    sender="foundry",
):
    async with engine.begin() as db:
        a = await artifact(db, sender, "summary", "Release one", text, None)
    h = await ok(
        client.post(
            "handoffs",
            json={
                "to": to,
                "intent": "share",
                "artifact_ids": [str(a["id"])],
                "expected_output": "a post",
            },
        )
    )
    if decision:
        found = (await ok(client.get("approvals")))["items"]
        ask = next(x for x in found if x["id"] == h["approval_id"])
        body = {"decision": decision, "payload_hash": ask["payload_hash"]}
        await ok(client.post(f"approvals/{ask['id']}/decision", json=body))
    return str(a["id"])


async def add_idea(client, title="Parser notes", note=NOTE, **more):
    return await ok(
        client.post("content/ideas", json={"title": title, "note": note} | more)
    )


async def patch(client, path, item, **change):
    return await ok(
        client.patch(
            f"content/{path}/{item['id']}", json={"version": item["version"]} | change
        )
    )


async def by_hand(client, *texts, format="post", privacy="ok_to_publish", **more):
    blocks = [{"text": t, "alt_text": None} for t in texts]
    d = await ok(
        client.post("content/drafts", json={"format": format, "blocks": blocks} | more)
    )
    if privacy and "idea_id" not in more:
        d = await patch(client, "drafts", d, privacy=privacy)
    return d


async def confirm(client, d, **more):
    """The owner confirms every open statement as their own experience."""
    for c in d["claims"]:
        if c["status"] in ("open", "stale"):
            body = {"kind": "experience", "status": "confirmed"} | more
            d = await ok(client.patch(f"content/claims/{c['id']}", json=body))
    return d


async def approve(client, d):
    return await ok(
        client.post(f"content/drafts/{d['id']}/ready", json={"version": d["version"]})
    )


async def put(client, d, blocks):
    return await ok(
        client.put(
            f"content/drafts/{d['id']}/blocks",
            json={"version": d["version"], "blocks": blocks},
        )
    )


def kept(d):
    return [{k: b[k] for k in ("id", "text", "alt_text")} for b in d["blocks"]]


async def ready_post(client, text="A calm note about parsers."):
    return await approve(client, await confirm(client, await by_hand(client, text)))


async def publish(client, d, number=1, days=0, **more):
    body = {
        "draft_id": d and d["id"],
        "platform": "x",
        "url": f"https://x.com/someone/status/{number}",
        "published_on": str(TODAY - timedelta(days=days)),
        "text_changed": False,
    }
    return await ok(client.post("content/publications", json=body | more))


async def test_mvp_flow(client):
    """Shared release to engagement, as in the chain that phase 4 must prove."""
    a = await shared(client)
    inbox = (await ok(client.get("content/inbox")))["items"]
    assert inbox[0]["from"] == "foundry" and inbox[0]["artifacts"][0]["id"] == a
    source = {"kind": "artifact", "title": "Release one", "artifact_id": a}
    idea = await add_idea(client, sources=[source])
    assert idea["privacy"] == "unsure" and idea["sources"][0]["private"]
    assert (await ok(client.get("content/inbox")))["items"] == []

    made = await ok(
        client.post(f"content/ideas/{idea['id']}/drafts", json={"format": "post"}), 202
    )
    assert made["draft"]["status"] == "generating" and made["run"]["is_mock"]
    run = await work()
    assert (
        run["status"] == "succeeded"
        and "no model was called" in run["result"]["summary"]
    )
    path = f"content/drafts/{made['draft']['id']}"
    d = await ok(client.get(path))
    assert d["status"] == "editing" and d["is_mock"] and len(d["hooks"]) >= 2

    # 70% is in the note, but not in the artifact: the owner has to look.
    c = next(c for c in d["claims"] if "70%" in c["text"])
    assert c["mismatch"] == ["70%"]
    body: dict = {"kind": "measured", "status": "confirmed"}
    await fails(
        client.patch(f"content/claims/{c['id']}", json=body), 422, "source_needed"
    )
    body["source"] = {"artifact_id": a}
    error = await fails(
        client.patch(f"content/claims/{c['id']}", json=body),
        422,
        "number_not_in_source",
    )
    assert error["details"]["numbers"] == ["70%"]
    text = d["blocks"][0]["text"].replace("from 70% ", "")
    d = await put(client, d, [{"id": d["blocks"][0]["id"], "text": text}])
    c = next(c for c in d["claims"] if "90%" in c["text"])
    assert c["status"] == "stale" and c["mismatch"] == []
    d = await ok(client.patch(f"content/claims/{c['id']}", json=body))
    d = await confirm(client, d)
    assert {b["kind"] for b in d["blockers"]} == {"flag", "privacy"}
    await fails(
        client.post(f"{path}/ready", json={"version": d["version"]}), 409, "not_ready"
    )
    idea = await ok(client.get(f"content/ideas/{idea['id']}"))
    idea = await patch(
        client,
        "ideas",
        idea,
        privacy="ok_to_publish",
        sources=[
            {k: v for k, v in idea["sources"][0].items() if k != "from_agent"}
            | {"private": False}
        ],
    )
    d = await approve(client, await ok(client.get(path)))
    assert d["status"] == "ready" and d["ready_sha256"] == d["content_sha256"]

    # An edit ends the approval, and the export with it.
    d = await put(client, d, [{"id": d["blocks"][0]["id"], "text": text + " Nice."}])
    assert d["status"] == "editing" and d["ready_sha256"] is None
    await fails(client.get(f"{path}/export"), 409, "not_ready")
    d = await approve(client, d)
    out = await client.get(f"{path}/export")
    assert out.text == text + " Nice." == d["blocks"][0]["text"]
    assert out.headers["x-approved-sha256"] == d["ready_sha256"]

    p = await publish(client, d, days=3)
    assert p["approved_sha256"] == d["ready_sha256"] and p["title"] == "Parser notes"
    assert (await ok(client.get(path)))["status"] == "published"
    assert (await ok(client.get(f"content/ideas/{idea['id']}")))["status"] == "used"
    csv = f"url,measured_on,impressions,likes,replies,reposts,clicks\n{p['url']},{TODAY},200,4,1,0,5\n"
    parsed = await ok(client.post("content/metrics/parse", json={"csv": csv}))
    assert (await ok(client.get("content/analytics")))["posts"][0]["latest"] is None
    await ok(client.post("content/metrics", json={"rows": parsed["rows"]}))
    result = await ok(client.get("content/analytics"))
    assert result["posts"][0]["engagement"] == {
        "value": 0.05,
        "numerator": 10,
        "denominator": 200,
    }
    assert not result["comparison"]["allowed"]


# Access and privacy


@pytest.mark.parametrize(
    "more", [{"decision": None}, {"decision": "reject"}, {"to": "vector"}]
)
async def test_only_work_approved_for_signal_is_readable(client, more):
    a = await shared(client, **more)
    source = {"kind": "artifact", "title": "x", "artifact_id": a}
    await fails(
        client.post("content/ideas", json={"title": "t", "sources": [source]}), 403
    )
    d = await by_hand(client, "We ran 3 tests.")
    await fails(
        client.patch(
            f"content/claims/{d['claims'][0]['id']}",
            json={"source": {"artifact_id": a}},
        ),
        403,
    )
    assert (await ok(client.get("content/inbox")))["items"] == []


async def test_private_text_stays_out_of_activity_runs_search_and_home(client):
    a = await shared(client)
    idea = await add_idea(
        client,
        f"{MARK} title",
        f"{MARK} note with 3 numbers. {KEY}",
        sources=[{"kind": "artifact", "title": MARK, "artifact_id": a}],
    )
    await ok(
        client.post(
            f"content/ideas/{idea['id']}/drafts",
            json={"format": "thread", "instructions": MARK},
        ),
        202,
    )
    await work()
    d = (await ok(client.get("content/drafts")))["items"][0]
    d = await ok(client.get(f"content/drafts/{d['id']}"))
    block = d["blocks"][0]
    edit = {"block_id": block["id"], "start": 0, "end": 8, "action": "shorten"}
    made = await ok(client.post(f"content/drafts/{d['id']}/edit", json=edit), 202)
    await work()
    await ok(
        client.post(
            f"content/proposals/{made['proposal']['id']}", json={"decision": "accept"}
        )
    )
    error = await fails(
        client.post(f"content/drafts/{d['id']}/ready", json={"version": 99}), 409
    )
    assert MARK not in str(error)
    d = await ok(client.get(f"content/drafts/{d['id']}"))
    error = await fails(
        client.post(f"content/drafts/{d['id']}/ready", json={"version": d["version"]}),
        409,
        "not_ready",
    )
    assert MARK not in str(error) and KEY not in str(d["flags"]) + str(d["blocks"])
    for path in ("activity?limit=500", f"search?q={MARK}", "home", "runs", "memories"):
        assert MARK not in (await client.get(path)).text, path
    async with engine.connect() as db:
        stored = await rows(db, "select payload::text t from core.jobs")
    assert MARK not in str(stored)
    for action in await home_actions():
        assert MARK not in str(action)


async def home_actions():
    assert PLUGIN.next_actions
    async with engine.connect() as db:
        return await PLUGIN.next_actions(db)


async def test_chat_reads_only_what_may_be_published(client):
    idea = await add_idea(client, f"{MARK} idea", f"note {KEY}")
    d = await by_hand(client, f"{MARK} text", idea_id=idea["id"])

    async def read(group, name, id=None):
        id = UUID(id) if id else None
        async with engine.connect() as db:
            if group == "contexts":
                return encode(await PLUGIN.contexts[name](id, db))
            return encode(await PLUGIN.tools[name][1](id, db))

    for name, id in (("idea", idea["id"]), ("content_draft", d["id"])):
        with pytest.raises(HTTPException) as caught:
            await read("contexts", name, id)
        assert caught.value.status_code == 403
    for name in PLUGIN.tools:
        assert MARK not in await read("tools", name)
    await patch(
        client,
        "ideas",
        await ok(client.get(f"content/ideas/{idea['id']}")),
        privacy="ok_to_publish",
    )
    text = await read("contexts", "idea", idea["id"])
    assert MARK in text and KEY not in text and "[removed]" in text
    assert MARK in await read("tools", "read_drafts")
    session = await ok(client.post("agents/signal/sessions"))
    other = await ok(client.post("agents/vector/sessions"))
    send = {"content": "hi", "context": {"kind": "idea", "id": idea["id"]}}
    await ok(client.post(f"sessions/{session['id']}/messages", json=send), 202)
    await fails(client.post(f"sessions/{other['id']}/messages", json=send), 403)


async def test_hosted_model_gets_nothing_undecided_and_no_secret(client, monkeypatch):
    sent = []

    async def profile(db, slug):
        found = await one(
            db,
            "select profile,provider,model,temperature,max_tokens,version,unconfigured from core.model_profiles where profile='balanced'",
        )
        return found | {"provider": "anthropic", "model": "test"}

    async def complete(profile, messages, limit):
        sent.append(encode(messages))
        reply = (
            {"after": "We tested files. Write to [removed]"}
            if "after" in messages[0]["content"]
            else {
                "hooks": [
                    {"text": "Parsers fail quietly", "kind": "observation"},
                    {"text": "Parsers quietly fail", "kind": "result"},
                ],
                "blocks": ["We improved it by 300%."],
            }
        )
        return encode(reply), Usage(calls=1, input_tokens=1, output_tokens=1)

    async def fine(db, provider):
        return None

    monkeypatch.setattr(generate, "choose_profile", profile)
    monkeypatch.setattr(assist, "complete", complete)
    monkeypatch.setattr(assist, "enabled", fine)
    for title, approved in ((MARK, False), ("Approved sound", True)):
        body = {"title": title, "text": f"{title} sample", "approved": approved}
        await ok(client.post("content/samples", json=body))
    idea = await add_idea(client, note=f"We tested files. {KEY}")
    path = f"content/ideas/{idea['id']}/drafts"
    await fails(client.post(path, json={"format": "post"}), 409, "private_idea")
    idea = await patch(client, "ideas", idea, privacy="ok_to_publish")
    made = await ok(client.post(path, json={"format": "post"}), 202)
    run = await work()
    assert run["status"] == "succeeded", run
    assert len(sent) == 1 and KEY not in sent[0] and MARK not in sent[0]
    assert "Approved sound sample" in sent[0]
    d = await ok(client.get(f"content/drafts/{made['draft']['id']}"))
    assert len(d["hooks"]) == 1 and run["result"]["uncertainties"]
    assert d["claims"][0]["status"] == "open" and not d["is_mock"]

    # A contact is masked for the model and put back. A secret stops the request.
    text = f"We tested files. Write to someone@example.invalid {KEY}"
    d = await put(client, d, [{"id": d["blocks"][0]["id"], "text": text}])
    body = {
        "block_id": d["blocks"][0]["id"],
        "start": 0,
        "end": 49,
        "action": "precise",
    }
    path = f"content/drafts/{d['id']}/edit"
    await fails(client.post(path, json=body | {"end": 60}), 409, "secret_in_text")
    made = await ok(client.post(path, json=body), 202)
    await work()
    assert "someone@" not in sent[-1]
    p = await ok(client.get(f"content/proposals/{made['proposal']['id']}"))
    assert p["after"] == "We tested files. Write to someone@example.invalid"

    # A draft without an idea has its own setting, and it counts too.
    own = await by_hand(client, "Calm words", privacy=None)
    body = {
        "block_id": own["blocks"][0]["id"],
        "start": 0,
        "end": 4,
        "action": "shorten",
    }
    path = f"content/drafts/{own['id']}/edit"
    await fails(client.post(path, json=body), 409, "private_idea")

    # Made private after the request: the worker refuses.
    made = await ok(
        client.post(f"content/ideas/{idea['id']}/drafts", json={"format": "post"}), 202
    )
    idea = await ok(client.get(f"content/ideas/{idea['id']}"))
    await patch(client, "ideas", idea, privacy="private")
    n = len(sent)
    assert (await work())["status"] == "failed" and len(sent) == n
    d = await ok(client.get(f"content/drafts/{made['draft']['id']}"))
    assert d["status"] == "failed"
    assert (await ok(client.get("content/drafts?status=failed")))["items"]


# Ideas


async def test_duplicates(client):
    a = await shared(client)
    source = {"kind": "artifact", "title": "x", "artifact_id": a, "private": False}
    one_ = await add_idea(client, sources=[source])
    assert one_["sources"][0]["private"]  # only a later decision can open it
    assert (await add_idea(client, "Other words entirely", sources=[source]))[
        "id"
    ] == one_["id"]
    error = await fails(
        client.post("content/ideas", json={"title": "the parser NOTES"}), 409, "similar"
    )
    assert error["details"]["id"] == one_["id"]
    two = await add_idea(client, "Parser notes", allow_similar=True)
    assert two["duplicate_of"] == one_["id"]
    await fails(
        client.patch(
            f"content/ideas/{two['id']}", json={"version": 1, "sources": [source]}
        ),
        409,
        "duplicate",
    )


async def test_idea_rules(client):
    await fails(client.post("content/ideas", json={"title": " "}), 422)
    await fails(client.post("content/ideas", json={"title": "a\x00"}), 422)
    await fails(
        client.post("content/ideas", json={"title": "a", "privacy": "ok_to_publish"}),
        422,
    )
    bad = {"kind": "link", "title": "x", "url": "javascript:alert(1)"}
    await fails(
        client.post("content/ideas", json={"title": "a", "sources": [bad]}), 422
    )
    await fails(
        client.post("content/ideas", json={"title": "a", "topic": "x"}),
        422,
        "unknown_topic",
    )
    idea = await add_idea(client)
    await patch(client, "ideas", idea, audience="engineers")
    await fails(
        client.patch(f"content/ideas/{idea['id']}", json={"version": 1}),
        409,
        "version_conflict",
    )
    d = await by_hand(client, "Hello", idea_id=idea["id"])
    assert d["privacy"] == "unsure" and d["title"] == "Parser notes"
    await fails(client.delete(f"content/ideas/{idea['id']}"), 409)
    await fails(
        client.patch(
            f"content/drafts/{d['id']}",
            json={"version": d["version"], "privacy": "ok_to_publish"},
        ),
        409,
        "invalid_state",
    )
    await ok(client.delete(f"content/drafts/{d['id']}"), 204)
    assert (await ok(client.get(f"content/ideas/{idea['id']}")))["status"] == "inbox"
    await ok(client.delete(f"content/ideas/{idea['id']}"), 204)


# Approval is bound to the exact content


@pytest.mark.parametrize(
    "change",
    [
        lambda b: [b[0] | {"text": b[0]["text"] + " "}, b[1]],
        lambda b: [b[1], b[0]],
        lambda b: [b[0]],
        lambda b: [b[0] | {"alt_text": "A chart"}, b[1]],
        lambda b: [b[0] | {"text": b[0]["text"] + "\n\n" + b[1]["text"]}],
        lambda b: [{"text": x["text"], "alt_text": None} for x in b],
    ],
    ids=["space", "order", "removed", "alt", "joined", "new ids"],
)
async def test_any_change_ends_the_approval(client, change):
    d = await by_hand(client, "A calm start.", "A calm end.", format="thread")
    d = await approve(client, d)
    same = await put(client, d, kept(d))
    assert same["status"] == "ready" and same["version"] == d["version"]
    d = await put(client, d, change(kept(d)))
    assert (d["status"], d["ready_sha256"]) == ("editing", None)
    await fails(client.get(f"content/drafts/{d['id']}/export"), 409, "not_ready")


async def test_the_things_around_a_draft_end_the_approval_too(client):
    idea = await add_idea(client)
    idea = await patch(client, "ideas", idea, privacy="ok_to_publish")
    d = await by_hand(client, "A calm note", idea_id=idea["id"])
    path = f"content/drafts/{d['id']}"

    async def ends(change):
        await approve(client, await ok(client.get(path)))
        await change
        assert (await ok(client.get(path)))["status"] == "editing"

    async def get_idea():
        return await ok(client.get(f"content/ideas/{idea['id']}"))

    await ends(patch(client, "ideas", await get_idea(), privacy="unsure"))
    await patch(client, "ideas", await get_idea(), privacy="ok_to_publish")
    source = [{"kind": "note", "title": "Diary", "private": True}]
    await ends(patch(client, "ideas", await get_idea(), sources=source))
    await patch(client, "ideas", await get_idea(), sources=[])
    await ends(ok(client.put("content/voice", json={"x_limit": 5})))
    d = await ok(client.get(path))
    assert [f["kind"] for f in d["flags"]] == ["over_limit"]
    await fails(
        client.patch(f"content/flags/{d['flags'][0]['id']}", json={"resolved": True}),
        409,
    )


async def test_claims_and_approval(client):
    d = await by_hand(client, "We ran 3 tests.")
    id = d["claims"][0]["id"]
    path = f"content/claims/{id}"
    await fails(client.patch(path, json={"status": "confirmed"}), 422, "kind_needed")
    await fails(client.patch(path, json={"status": "reworded"}), 422)
    await fails(
        client.patch(
            path, json={"status": "confirmed", "kind": "opinion", "text": "x"}
        ),
        409,
        "text_changed",
    )
    bad = {"kind": "measured", "status": "confirmed", "source": {"note": "  "}}
    await fails(client.patch(path, json=bad), 422, "source_needed")
    sourced = bad | {"source": {"note": "My log"}}
    d = await approve(client, await ok(client.patch(path, json=sourced)))
    # Losing its source opens the claim again.
    d = await ok(client.patch(path, json={"source": None}))
    assert d["claims"][0]["status"] == "open" and d["status"] == "editing"
    d = await approve(client, await ok(client.patch(path, json=sourced)))
    d = await ok(client.patch(path, json={"status": "open"}))
    assert d["status"] == "editing" and d["blockers"][0]["id"] == id


async def test_false_number_against_the_artifact(client):
    a = await shared(client, "90 files")
    d = await by_hand(client, "We tested 900 files.")
    path = f"content/claims/{d['claims'][0]['id']}"
    body = {"kind": "experience", "status": "confirmed", "source": {"artifact_id": a}}
    await fails(client.patch(path, json=body), 422, "number_not_in_source")
    d = await ok(client.patch(path, json=body | {"confirm_mismatch": True}))
    assert d["claims"][0]["status"] == "confirmed" and d["claims"][0]["mismatch"] == [
        "900"
    ]
    # Another false number is not covered by that confirmation.
    d = await put(
        client, d, [{"id": d["blocks"][0]["id"], "text": "We tested 800 files."}]
    )
    assert d["claims"][0]["status"] == "stale"
    await fails(
        client.patch(path, json={"status": "confirmed"}), 422, "number_not_in_source"
    )


async def test_removed_source_makes_its_claims_stale(client):
    a = await shared(client, "90 files")
    source = {"kind": "artifact", "title": "x", "artifact_id": a}
    idea = await add_idea(client, sources=[source])
    d = await by_hand(client, "We tested 90 files.", idea_id=idea["id"])
    body = {"kind": "measured", "status": "confirmed", "source": {"artifact_id": a}}
    await ok(client.patch(f"content/claims/{d['claims'][0]['id']}", json=body))
    idea = await ok(client.get(f"content/ideas/{idea['id']}"))
    await patch(client, "ideas", idea, sources=[])
    c = (await ok(client.get(f"content/drafts/{d['id']}")))["claims"][0]
    assert c["status"] == "stale" and c["source"] is None


async def test_unlisted_sentence_becomes_a_claim(client):
    text = "\U0001f600 The model hallucinates on long prompts. Hello."
    d = await approve(client, await by_hand(client, text))
    u = d["unlisted"][0]
    assert (
        text[u["start"] : u["end"]].endswith("long prompts.")
        and len(d["unlisted"]) == 2
    )
    path = f"content/drafts/{d['id']}/claims"
    await fails(client.post(path, json=u | {"end": len(text)}), 422)
    d = await ok(client.post(path, json=u))
    assert d["status"] == "editing" and len(d["claims"]) == len(d["unlisted"]) == 1
    assert len((await ok(client.post(path, json=u)))["claims"]) == 1
    d = await approve(client, await confirm(client, d))
    d = await put(client, d, [{"id": d["blocks"][0]["id"], "text": text + " Bye."}])
    assert [c["status"] for c in d["claims"]] == ["confirmed"]


async def test_flags(client):
    d = await by_hand(client, f"Insane tool, see {KEY}")
    by = {f["kind"]: f for f in d["flags"]}
    await fails(
        client.patch(f"content/flags/{by['secret']['id']}", json={"resolved": True}),
        409,
    )
    await fails(
        client.post(f"content/drafts/{d['id']}/ready", json={"version": d["version"]}),
        409,
    )
    d = await ok(
        client.patch(f"content/flags/{by['hype']['id']}", json={"resolved": True})
    )
    hype = by["hype"]["id"]
    block = d["blocks"][0]["id"]
    d = await put(client, d, [{"id": block, "text": "An insane tool: INSANE"}])
    d = await put(client, d, [{"id": block, "text": "Oh, Insane tool"}])
    assert [f["resolved"] for f in d["flags"]] == [False]
    assert d["flags"][0]["id"] != hype
    await ok(client.put("content/voice", json={"never_words": ["tool"]}))
    d = await ok(client.get(f"content/drafts/{d['id']}"))
    assert [f["kind"] for f in d["flags"]] == ["never_word", "hype"]


async def test_resolved_flag_survives_an_unrelated_edit(client):
    d = await by_hand(client, "Insane tool")
    d = await ok(
        client.patch(f"content/flags/{d['flags'][0]['id']}", json={"resolved": True})
    )
    d = await put(
        client, d, [{"id": d["blocks"][0]["id"], "text": "Well. Insane tool"}]
    )
    assert d["flags"][0]["resolved"]


async def test_thread_near_the_limit(client):
    d = await by_hand(
        client,
        "a" * 280,
        "b" * 278 + "\U0001f600",
        "c" * 279 + "\U0001f600",
        format="thread",
    )
    assert [b["count"]["over"] for b in d["blocks"]] == [False, False, True]
    assert [b["kind"] for b in d["blockers"]] == ["flag"]
    log = await by_hand(client, "a" * 900, format="log")
    assert log["blocks"][0]["count"]["limit"] is None and log["blockers"] == []


async def test_empty_drafts_cannot_be_ready(client):
    for d in (await by_hand(client), await by_hand(client, "  \n")):
        assert [b["kind"] for b in d["blockers"]] == ["empty"]
    await fails(
        client.post(
            "content/drafts",
            json={"format": "post", "blocks": [{"text": "a"}, {"text": "b"}]},
        ),
        422,
    )
    await fails(
        client.put(
            f"content/drafts/{d['id']}/blocks",
            json={"version": d["version"], "blocks": [{"text": "a"}, {"text": "b"}]},
        ),
        422,
    )
    other = await by_hand(client, "x")
    stolen = {
        "version": d["version"],
        "blocks": [{"id": other["blocks"][0]["id"], "text": "a"}],
    }
    await fails(client.put(f"content/drafts/{d['id']}/blocks", json=stolen), 422)


async def test_text_is_stored_exactly(client):
    text = " cafe\u0301\r\n\U0001f468\u200d\U0001f469 \ttail "
    d = await by_hand(client, text)
    assert d["blocks"][0]["text"] == text
    d = await approve(client, d)
    out = await client.get(f"content/drafts/{d['id']}/export")
    assert out.content == text.encode()


async def test_versions_and_restore(client):
    d = await by_hand(client, "We ran 3 tests.")
    d = await confirm(client, d)
    d = await put(client, d, [{"id": d["blocks"][0]["id"], "text": "We ran 5 tests."}])
    path = f"content/drafts/{d['id']}"
    assert [v["number"] for v in d["versions"]] == [1, 2]
    old = await ok(client.get(f"{path}/versions/1"))
    assert old["blocks"] == [{"text": "We ran 3 tests.", "alt_text": None}]
    await fails(client.post(f"{path}/restore", json={"version": 1, "number": 1}), 409)
    d = await ok(
        client.post(f"{path}/restore", json={"version": d["version"], "number": 1})
    )
    assert d["blocks"][0]["text"] == "We ran 3 tests." and len(d["versions"]) == 3
    assert d["claims"][0]["status"] == "stale"
    assert (
        d["versions"][0]["sha256"] == d["versions"][2]["sha256"] == d["content_sha256"]
    )
    await fails(
        client.post(f"{path}/restore", json={"version": d["version"], "number": 9}), 404
    )


async def test_choosing_an_opening(client):
    idea = await add_idea(client)
    idea = await patch(client, "ideas", idea, privacy="ok_to_publish")
    made = await ok(
        client.post(f"content/ideas/{idea['id']}/drafts", json={"format": "thread"}),
        202,
    )
    await work()
    path = f"content/drafts/{made['draft']['id']}"
    d = await ok(client.get(path))
    body = d["blocks"][0]["text"]
    for hook in d["hooks"][1:]:
        d = await patch(client, "drafts", d, chosen_hook_id=hook["id"])
        assert d["blocks"][0]["text"] == f"{hook['text']}\n\n{body}"
        assert d["chosen_hook_id"] == hook["id"]
    bad = {"version": d["version"], "chosen_hook_id": d["id"]}
    await fails(client.patch(path, json=bad), 422)


async def test_retry_of_a_failed_draft(client, monkeypatch):
    def broken(*args):
        raise ValueError("no")

    idea = await add_idea(client)
    monkeypatch.setattr(generate, "compose", broken)
    made = await ok(
        client.post(f"content/ideas/{idea['id']}/drafts", json={"format": "post"}), 202
    )
    path = f"content/drafts/{made['draft']['id']}"
    await fails(client.put(f"{path}/blocks", json={"version": 1, "blocks": []}), 409)
    await work()
    assert (await ok(client.get(path)))["status"] == "failed"
    monkeypatch.undo()
    await ok(client.post(f"runs/{made['run']['id']}/retry"))
    assert (await ok(client.get(path)))["status"] == "generating"
    await work()
    d = await ok(client.get(path))
    assert d["status"] == "editing" and d["blocks"]


# Proposals


async def propose(client, d, action="shorten", start=0, end=None):
    b = d["blocks"][0]
    body = {
        "block_id": b["id"],
        "start": start,
        "end": end or len(b["text"]),
        "action": action,
    }
    made = await ok(client.post(f"content/drafts/{d['id']}/edit", json=body), 202)
    await work()
    return await ok(client.get(f"content/proposals/{made['proposal']['id']}"))


async def test_proposals(client):
    text = "\U0001f600 It is really very calm. It is really fine."
    d = await by_hand(client, text)
    d = await approve(client, await confirm(client, d))
    path = f"content/drafts/{d['id']}"
    start = text.index("It")
    p = await propose(client, d, start=start, end=text.index(" It is really fine"))
    assert (p["before"], p["after"]) == ("It is really very calm.", "It is calm.")
    assert p["status"] == "open" and p["is_mock"]
    assert (await ok(client.get(path)))["status"] == "ready"  # nothing changed yet
    d = await ok(
        client.post(f"content/proposals/{p['id']}", json={"decision": "accept"})
    )
    assert d["blocks"][0]["text"] == "\U0001f600 It is calm. It is really fine."
    assert d["status"] == "editing"
    await fails(
        client.post(f"content/proposals/{p['id']}", json={"decision": "accept"}),
        409,
        "invalid_state",
    )

    # The block changes meanwhile, or a newer proposal takes its place.
    p = await propose(client, d)
    d = await put(client, d, [{"id": d["blocks"][0]["id"], "text": "It is just new."}])
    shown = await ok(client.get(f"content/proposals/{p['id']}"))
    assert shown["status"] == "stale"
    await fails(
        client.post(f"content/proposals/{p['id']}", json={"decision": "accept"}),
        409,
        "text_changed",
    )
    first = await propose(client, d)
    second = await propose(client, d)
    assert (await ok(client.get(f"content/proposals/{first['id']}")))[
        "status"
    ] == "stale"
    d = await ok(
        client.post(f"content/proposals/{second['id']}", json={"decision": "reject"})
    )
    assert d["blocks"][0]["text"] == "It is just new."
    b = {"block_id": d["blocks"][0]["id"], "action": "shorten"}
    for span in (
        {"start": 0, "end": 999},
        {"start": 3, "end": 3},
        {"start": -1, "end": 2},
    ):
        await fails(client.post(f"{path}/edit", json=b | span), 422)
    body = b | {"start": 0, "end": 5, "action": "evidence"}
    await fails(client.post(f"{path}/edit", json=body), 409, "no_source")


async def test_evidence_never_names_a_private_source(client):
    sources = [{"kind": "note", "title": MARK, "private": True}]
    idea = await add_idea(client, sources=sources)
    d = await by_hand(client, "Parsers are fun.", idea_id=idea["id"])
    b = {"block_id": d["blocks"][0]["id"], "start": 0, "end": 16, "action": "evidence"}
    await fails(client.post(f"content/drafts/{d['id']}/edit", json=b), 409, "no_source")
    idea = await ok(client.get(f"content/ideas/{idea['id']}"))
    sources = [
        idea["sources"][0],
        {"kind": "link", "title": "Docs", "url": "https://example.com/a"},
    ]
    del sources[0]["from_agent"]
    await patch(client, "ideas", idea, sources=sources)
    p = await propose(client, d, "evidence")
    assert p["after"] == "Parsers are fun. (Source: Docs, https://example.com/a)"


async def test_a_named_source_is_no_claim_until_it_is_private(client):
    source = {"kind": "link", "title": "We won 50%", "url": "https://example.com/a"}
    idea = await add_idea(client, sources=[source])
    d = await by_hand(client, "Parsers are fun.", idea_id=idea["id"])
    p = await propose(client, d, "evidence")
    assert p["new_claims"] == []
    path = f"content/drafts/{d['id']}"
    d = await ok(
        client.post(f"content/proposals/{p['id']}", json={"decision": "accept"})
    )
    assert "(Source: We won 50%" in d["blocks"][0]["text"] and d["claims"] == []
    own = d["blocks"][0] | {"text": "Parsers are fun. (Source: we won 90%)"}
    own.pop("count", None)
    d = await put(client, d, [{"id": own["id"], "text": own["text"]}])
    assert [c["text"] for c in d["claims"]] == ["(Source: we won 90%)"]
    assert (await ok(client.get(path)))["claims"]


async def test_every_measurement_is_listed(client):
    p = await publish(client, await ready_post(client), 7)
    other = await publish(client, None, 9)
    days = [str(TODAY - timedelta(days=n)) for n in (0,)]
    row = {"publication_id": p["id"], "measured_on": days[0], "source": "manual"}
    numbers = {"impressions": 100, "likes": None}
    await ok(client.post("content/metrics", json={"rows": [row | numbers]}))
    url = "content/publications/{}/metrics"
    found = await ok(client.get(url.format(p["id"])))
    assert [(m["impressions"], m["likes"]) for m in found["items"]] == [(100, None)]
    assert (await ok(client.get(url.format(other["id"]))))["items"] == []
    async with engine.begin() as db:
        # An older day, which the API refuses for a post of today.
        await execute(
            db,
            "update content.publications set published_on=published_on-9 where id=:i",
            i=p["id"],
        )
    older = row | {"measured_on": str(TODAY - timedelta(days=3)), "impressions": 5}
    await ok(client.post("content/metrics", json={"rows": [older]}))
    found = (await ok(client.get(url.format(p["id"]))))["items"]
    assert [m["impressions"] for m in found] == [100, 5] and found[1]["id"]
    await ok(client.delete(f"content/metrics/{found[0]['id']}"), 204)
    assert len((await ok(client.get(url.format(p["id"]))))["items"]) == 1
    missing = "00000000-0000-0000-0000-000000000000"
    await fails(client.get(url.format(missing)), 404)


# Publications, calendar and numbers


async def test_publications(client):
    d = await by_hand(client, "Not approved 1")
    body = {
        "draft_id": d["id"],
        "platform": "x",
        "url": "https://x.com/a/status/7",
        "published_on": str(TODAY),
        "text_changed": False,
    }
    await fails(client.post("content/publications", json=body), 409, "not_ready")
    d = await ready_post(client)
    p = await publish(client, d, 7)
    again = await publish(client, d, 7, url="https://twitter.com/b/status/007?s=20")
    assert again["id"] == p["id"]
    assert len((await ok(client.get("content/publications")))["items"]) == 1
    path = f"content/drafts/{d['id']}"
    await fails(client.put(f"{path}/blocks", json={"version": 9, "blocks": []}), 409)
    d = await ok(client.get(path))
    await fails(
        client.put(f"{path}/blocks", json={"version": d["version"], "blocks": []}),
        409,
        "invalid_state",
    )
    await fails(client.delete(path), 409)
    assert (await client.get(f"{path}/export")).status_code == 200
    await fails(
        client.post("content/publications", json=body | {"url": "https://x.com/a"}),
        422,
        "url_not_recognised",
    )
    late = body | {
        "draft_id": None,
        "url": "https://x.com/a/status/8",
        "published_on": str(TODAY + timedelta(days=2)),
    }
    await fails(client.post("content/publications", json=late), 422)
    alone = await publish(client, None, 9)
    assert alone["title"] == "Post on X" and alone["approved_sha256"] is None


async def test_two_records_at_once_are_one(client):
    d = await ready_post(client)
    first, second = await asyncio.gather(publish(client, d), publish(client, d))
    assert first["id"] == second["id"]


async def test_edit_and_approval_at_once_never_approve_unseen_text(client):
    d = await by_hand(client, "A calm note")
    path = f"content/drafts/{d['id']}"
    blocks = [{"id": d["blocks"][0]["id"], "text": "Another note"}]
    answers = await asyncio.gather(
        client.post(f"{path}/ready", json={"version": d["version"]}),
        client.put(f"{path}/blocks", json={"version": d["version"], "blocks": blocks}),
    )
    assert sorted(a.status_code for a in answers) == [200, 409]


async def test_calendar(client):
    await ok(client.put("content/voice", json={"posts_per_week": 1}))
    idea = await add_idea(client)
    d = await ready_post(client)
    # Monday and Sunday of one week. The view starts on that Sunday.
    for day, more in (
        ("2027-06-07", {"idea_id": idea["id"]}),
        ("2027-06-13", {"draft_id": d["id"]}),
    ):
        slot = await ok(
            client.post("content/slots", json={"date": day, "note": "n"} | more)
        )
    c = await ok(client.get("content/calendar?from=2027-06-13&to=2027-06-20"))
    assert [s["state"] for s in c["slots"]] == ["ready"]
    assert [w["week_of"] for w in c["warnings"]] == ["2027-06-07"]
    assert "posts nothing" in c["note"]
    both = {"version": 1, "idea_id": idea["id"]}
    await fails(client.patch(f"content/slots/{slot['id']}", json=both), 422)
    moved = await patch(client, "slots", slot, date="2027-06-14")
    assert moved["date"] == "2027-06-14" and moved["draft_id"] == d["id"]
    c = await ok(client.get("content/calendar?from=2027-06-07&to=2027-06-20"))
    assert c["warnings"] == [] and len(c["slots"]) == 2
    await fails(client.get("content/calendar?from=2027-06-20&to=2027-06-07"), 422)
    await ok(client.get("content/calendar"))
    await ok(client.delete(f"content/slots/{slot['id']}"), 204)


async def test_metrics_are_all_or_nothing(client):
    first = await publish(client, None, 1, days=5)
    second = await publish(client, None, 2, days=5)
    row = {"publication_id": first["id"], "measured_on": str(TODAY), "likes": 0}
    saved = await ok(client.post("content/metrics", json={"rows": [row]}))
    assert saved["items"][0]["likes"] == 0 and saved["items"][0]["clicks"] is None
    other = row | {"publication_id": second["id"]}
    error = await fails(
        client.post("content/metrics", json={"rows": [other, row | {"likes": 9}]}),
        409,
        "duplicate",
    )
    assert [i["likes"] for i in error["details"]["items"]] == [0]
    a = await ok(client.get("content/analytics"))
    assert [bool(p["latest"]) for p in a["posts"]] == [True, False]
    assert all(p["engagement"]["value"] is None for p in a["posts"])
    for bad in (
        [other, other],
        [other | {"likes": None}],
        [other | {"likes": -1}],
        [other | {"measured_on": str(TODAY - timedelta(days=6))}],
        [other | {"measured_on": str(TODAY + timedelta(days=2))}],
    ):
        await fails(client.post("content/metrics", json={"rows": bad}), 422)
    await fails(
        client.post("content/metrics/parse", json={"csv": "a,b\n1,2"}),
        422,
        "unreadable_file",
    )


async def test_empty_analytics_and_filters(client):
    a = await ok(client.get("content/analytics"))
    assert a["posts"] == a["groups"] == [] and not a["comparison"]["allowed"]
    assert a["notes"] == ["There are no posts in this period."]
    await ok(client.put("content/voice", json={"topics": ["parsers"]}))
    idea = await add_idea(client, topic="parsers")
    await patch(client, "ideas", idea, privacy="ok_to_publish")
    d = await approve(client, await by_hand(client, "Calm", idea_id=idea["id"]))
    p = await publish(client, d, days=5)
    for day, likes in ((3, 1), (1, 3)):
        row = {
            "publication_id": p["id"],
            "measured_on": str(TODAY - timedelta(days=day)),
            "impressions": 10,
            "likes": likes,
            "replies": 0,
            "reposts": 0,
            "clicks": 0,
        }
        await ok(client.post("content/metrics", json={"rows": [row]}))
    a = await ok(client.get("content/analytics?format=post"))
    assert a["posts"][0]["engagement"]["value"] == 0.3  # the newest measurement
    assert [(g["by"], g["name"], g["n"]) for g in a["groups"]] == [
        ("format", "post", 1),
        ("topic", "parsers", 1),
    ]
    assert (await ok(client.get("content/analytics?format=log")))["posts"] == []
    assert (await ok(client.get(f"content/analytics?to={TODAY - timedelta(days=9)}")))[
        "posts"
    ] == []


async def test_voice_samples_and_experiments(client):
    v = await ok(client.get("content/voice"))
    assert v["version"] == 0 and v["x_limit"] == 280
    assert {"audience", "samples", "posts_per_week"} <= set(
        v["completeness"]["missing"]
    )
    v = await ok(client.put("content/voice", json={"audience": "Engineers"}))
    assert v["version"] == 1 and "audience" not in v["completeness"]["missing"]
    await fails(
        client.put("content/voice", json={"version": 0}), 409, "version_conflict"
    )
    for text, approved in (("Great day!", True), ("A calm day.", False)):
        s = await ok(
            client.post(
                "content/samples",
                json={"title": "s", "text": text, "approved": approved},
            )
        )
    assert (await ok(client.get("content/samples")))["conflicts"] == []
    await ok(client.patch(f"content/samples/{s['id']}", json={"approved": True}))
    found = await ok(client.get("content/samples"))
    assert (
        len(found["items"]) == 2 and found["conflicts"][0]["setting"] == "exclamation"
    )
    await ok(client.delete(f"content/samples/{s['id']}"), 204)
    body = {
        "hypothesis": "Questions help",
        "one_change": "First line",
        "measure": "Engagement",
        "needed_posts": 10,
    }
    e = await ok(client.post("content/experiments", json=body))
    e = await patch(client, "experiments", e, status="running")
    assert e["status"] == "running" and e["version"] == 2


async def test_same_request_twice_is_one_record(client):
    idea = await add_idea(client)
    head = {"Idempotency-Key": "signal-test"}
    path = f"content/ideas/{idea['id']}/drafts"
    one_, two = [
        await ok(client.post(path, json={"format": "post"}, headers=head), 202)
        for _ in range(2)
    ]
    assert one_["draft"]["id"] == two["draft"]["id"]


async def test_database_refuses_what_python_would(client):
    d = await ready_post(client)
    await publish(client, d)
    for sql in (
        "update content.drafts set content_sha256=repeat('a',64)",
        "update content.drafts set ready_sha256=null",
        "insert into content.publications(platform,post_key,post_id,url,published_on,text_changed) values('x','1','1','https://x.com/a/status/1',current_date,false)",
        "insert into content.flags(draft_id,position,kind,label,blocking,resolved) select id,1,'secret','x',true,true from content.drafts",
        "insert into content.flags(draft_id,position,kind,label,blocking) select id,1,'secret','x',false from content.drafts",
    ):
        with pytest.raises(IntegrityError):
            async with engine.begin() as db:
                await execute(db, sql)


async def test_lists_use_a_fixed_number_of_queries(client):
    from sqlalchemy import event

    async def queries(path):
        seen = []

        def watch(conn, cursor, statement, *rest):
            seen.append(statement)

        event.listen(engine.sync_engine, "before_cursor_execute", watch)
        await ok(client.get(path))
        event.remove(engine.sync_engine, "before_cursor_execute", watch)
        return len(seen)

    paths = [
        "content/ideas",
        "content/drafts",
        "content/publications",
        "content/analytics",
        "content/calendar",
        "content/inbox",
        "content/samples",
    ]

    async def fill(n):
        idea = await add_idea(client, f"{n} {'abcdefgh'[n] * 5}")
        await by_hand(client, "We ran 3 tests.", idea_id=idea["id"])
        await publish(client, None, n + 1)

    await fill(0)
    before = [await queries(p) for p in paths]
    for n in range(1, 5):
        await fill(n)
    assert [await queries(p) for p in paths] == before


def test_export_hash_is_not_the_file_hash():
    from atlas.agents.signal.writing import Part, export, fingerprint

    parts = [Part("a", "A chart"), Part("b")]
    text = export("thread", parts, False)
    assert text == "a\n\n---\n\nb"
    assert sha256(text.encode()).hexdigest() != fingerprint("thread", parts)
    assert "_Picture: A chart_" in export("thread", parts, True)


async def test_demo_is_labelled_and_can_be_removed(client):
    mine = await add_idea(client)
    for _ in range(2):
        async with engine.begin() as db:
            await demo.seed_demo(db)
    ideas = (await ok(client.get("content/ideas")))["items"]
    assert sorted(i["is_demo"] for i in ideas) == [False, True]
    d = (await ok(client.get("content/drafts")))["items"]
    assert len(d) == 1 and d[0]["is_demo"] and d[0]["open_claims"]
    async with engine.begin() as db:
        await demo.clear_demo(db)
    ideas = (await ok(client.get("content/ideas")))["items"]
    assert [i["id"] for i in ideas] == [mine["id"]]
    assert (await ok(client.get("content/drafts")))["items"] == []


async def measure(client, p, days, likes):
    row = {
        "publication_id": p["id"],
        "measured_on": str(TODAY - timedelta(days=days)),
        "impressions": 10,
        "likes": likes,
        "replies": 0,
        "reposts": 0,
        "clicks": 0,
    }
    return (await ok(client.post("content/metrics", json={"rows": [row]})))["items"][0]


async def test_wrong_measurement_is_deleted(client):
    p = await publish(client, None, days=5)
    await measure(client, p, 3, 1)
    wrong = await measure(client, p, 1, 9)

    async def shown():
        return (await ok(client.get("content/analytics")))["posts"][0]

    assert (await shown())["latest"]["id"] == wrong["id"]
    await ok(client.delete(f"content/metrics/{wrong['id']}"), 204)
    old = (await shown())["latest"]
    assert old["likes"] == 1
    await ok(client.delete(f"content/metrics/{old['id']}"), 204)
    # Nothing measured is unknown, not 0.
    assert (await shown())["engagement"]["value"] is None
    assert (await shown())["latest"] is None
    await fails(client.delete(f"content/metrics/{wrong['id']}"), 404)
    await measure(client, p, 1, 2)  # the day is free again


async def test_wrong_publication_is_deleted(client):
    idea = await add_idea(client, MARK)
    await patch(client, "ideas", idea, privacy="ok_to_publish")
    d = await approve(client, await by_hand(client, "Calm", idea_id=idea["id"]))
    path, sha = f"content/drafts/{d['id']}", d["ready_sha256"]
    first = await publish(client, d, 1, days=5)
    second = await publish(client, d, 2, days=5)
    await measure(client, first, 1, 1)
    await ok(client.delete(f"content/publications/{first['id']}"), 204)
    assert (await ok(client.get(path)))["status"] == "published"  # one record is left
    await ok(client.delete(f"content/publications/{second['id']}"), 204)
    d = await ok(client.get(path))
    assert (d["status"], d["ready_sha256"]) == ("ready", sha)
    assert (await ok(client.get(f"content/ideas/{idea['id']}")))["status"] == "drafting"
    assert (await ok(client.get("content/analytics")))["posts"] == []
    async with engine.connect() as db:
        assert await rows(db, "select id from content.metric_snapshots") == []
    await fails(client.delete(f"content/publications/{second['id']}"), 404)
    log = (await client.get("activity")).text
    assert "deleted a wrong record" in log and MARK not in log
    await publish(client, d, 1)  # the same address can be recorded again


@pytest.mark.parametrize("change", ["privacy", "limit", "text"])
async def test_draft_is_not_ready_again_when_something_changed(client, change):
    idea = await add_idea(client)
    idea = await patch(client, "ideas", idea, privacy="ok_to_publish")
    d = await approve(client, await by_hand(client, "Calm", idea_id=idea["id"]))
    p = await publish(client, d)
    if change == "privacy":
        idea = await ok(client.get(f"content/ideas/{idea['id']}"))
        await patch(client, "ideas", idea, privacy="private")
    elif change == "limit":
        await ok(client.put("content/voice", json={"x_limit": 2}))
    else:
        async with engine.begin() as db:
            await execute(db, "update content.draft_blocks set text='Other'")
    await ok(client.delete(f"content/publications/{p['id']}"), 204)
    d = await ok(client.get(f"content/drafts/{d['id']}"))
    assert (d["status"], d["ready_sha256"]) == ("editing", None)
