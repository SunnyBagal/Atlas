"""Synthetic data. Verify immutability even outside HTTP handlers."""

import pytest
from sqlalchemy.exc import IntegrityError

from atlas.core.db import engine, execute, one


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    async def empty():
        return None, set(), False

    monkeypatch.setattr("atlas.core.discovery.inventory", empty)


async def test_sql_freezes(client):
    async with engine.begin() as db:

        async def refuses(sql):
            with pytest.raises(IntegrityError, match="Frozen"):
                async with db.begin_nested():
                    await execute(db, sql)

        pid = (
            await one(
                db,
                "insert into research.papers(title,authors,kind,publication_status,read,topics) values('Synthetic','{}','article','unknown','unread','{}') returning id",
            )
        )["id"]
        version = (
            await one(
                db,
                "insert into research.versions(paper_id,label) values(:p,'manual') returning id",
                p=pid,
            )
        )["id"]
        pg = await one(
            db,
            "insert into research.passages(version_id,position,text,sha256) values(:v,1,'hello',repeat('a',64)) returning id",
            v=version,
        )
        for assignment in (
            "text='changed'",
            "page=3",
            "position=9",
            "sha256=repeat('b',64)",
        ):
            await refuses("update research.passages set " + assignment)
        r = await one(
            db,
            "insert into research.reviews(version_id,basis) values(:v,'full_text') returning id",
            v=version,
        )
        claim = await one(
            db,
            "insert into research.claims(review_id,text,by_author,kind,stance) values(:r,'a','authors','claim','unclear') returning id",
            r=r["id"],
        )
        await execute(
            db,
            "insert into research.evidence(claim_id,passage_id,start_pos,end_pos,relation) values(:c,:p,0,2,'supports')",
            c=claim["id"],
            p=pg["id"],
        )
        await execute(
            db,
            "insert into research.results(review_id,position,metric) values(:r,0,'a')",
            r=r["id"],
        )
        await execute(db, "update research.reviews set status='final'")
        for sql in (
            "update research.reviews set method='changed'",
            "update research.reviews set status='draft',critique='new'",
            "update research.claims set text='other'",
            "delete from research.results",
            "update research.evidence set end_pos=3",
            "delete from research.evidence",
            "insert into research.claims(review_id,text,by_author,kind,stance) select id,'b','owner','result','supported' from research.reviews",
        ):
            await refuses(sql)
        await execute(db, "update research.reviews set status='draft'")
        await execute(db, "update research.claims set text='other'")
        exp = await one(
            db,
            """insert into research.experiments(title,hypothesis,falsified_by,baselines,controls,seeds,data_source,metric,analysis_plan,success_rule,failure_rule,status,plan_sha256)
        values('test','h','f','','','{}','','acc','count','win','lose','locked',repeat('a',64)) returning id""",
        )
        for col in (
            "seeds='{2}'",
            "plan_sha256=repeat('b',64)",
            "analysis_plan='changed'",
            "title='new'",
        ):
            await refuses("update research.experiments set " + col)
        await refuses(
            "insert into research.experiment_papers(experiment_id,paper_id) select e.id,p.id from research.experiments e,research.papers p"
        )
        await execute(
            db,
            "insert into research.deviations(experiment_id,text) values(:e,'changed hardware')",
            e=exp["id"],
        )
        await refuses("update research.deviations set text='changed'")
        await refuses("delete from research.deviations")
        await execute(
            db,
            "insert into research.runs(experiment_id,origin,environment,finished_at) values(:e,'recorded','local',now())",
            e=exp["id"],
        )
        for col in (
            "code='changed'",
            "code_sha256=repeat('c',64)",
            "stdout='changed'",
            "finished_at=null",
        ):
            await refuses("update research.runs set " + col)
        await execute(db, "update research.runs set outcome='inconclusive'")
