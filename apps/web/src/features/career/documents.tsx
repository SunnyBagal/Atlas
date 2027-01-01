import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { career, type Claim, cq, type Resume } from '@/api/career';
import { useParam, useSubject } from '@/app/hooks';
import { date, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, InlineError, Loaded, Overlay, toast, toastError } from '@/ui/kit';
import { Markdown } from '@/ui/markdown';
import { Status } from '@/ui/status';
import { DraftStatus } from './application';
import { DraftReview } from './draft';
import { DRAFTS } from './shared';

export default function Documents() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [draft, setDraft] = useParam('draft');
  const [adding, setAdding] = useParam('add');
  const resumes = useQuery(cq.resumes());
  const apps = useQuery(cq.applications());
  if (draft) return <DraftReview key={draft} id={draft} onBack={() => setDraft(null)} />;
  const drafts = (apps.data?.items ?? []).flatMap((a) => a.drafts.map((d) => ({ ...d, job: a.job }))).toSorted((a, b) => b.created_at.localeCompare(a.created_at));
  const add = <Button variant="primary" className="lg" onClick={() => setAdding('1')}><Plus />Add a résumé</Button>;
  return (
    <Loaded query={resumes} lines={8}>{({ items }) => (
      <>
        {items.length || id ? <h1 className="sr">Documents</h1> : null}
        {!items.length && !id ? <FirstVisit title="Drafts that only say what is true" action={add}
          steps={[{ title: 'Paste your résumé', text: 'Plain text or Markdown. It stays on this computer.' }, { title: 'Confirm each claim', text: 'Only what you could explain in an interview.' }, { title: 'Draft for one job', text: 'Every change is marked, and you accept or reject it.' }]}
          example={<ul className="vc-ex-claims"><li><p>Built nightly data checks in Python and SQL</p><Status value="confirmed" label="Confirmed by you" /></li><li><p>Trained text classifiers with PyTorch</p><Status value="confirmed" label="Confirmed by you" /></li><li><p>Led a team of five</p><Status value="unverified" label="Not confirmed" /></li></ul>}>
          Each bullet line of your résumé becomes a claim. Vector writes a résumé or a letter for a job from those claims, and marks anything they do not support.
        </FirstVisit> : (
          <div className="split">
            <section aria-label="Documents"><div className="pick-head"><h2>Résumés</h2><Button small onClick={() => setAdding('1')}><Plus />Add</Button></div>
              <ul>{items.map((r) => <li key={r.id}><button type="button" className="pick" aria-current={r.id === (id ?? items[0]?.id)} onClick={() => void navigate(`/vector/documents/${r.id}`)}><span>{r.name}</span><span className="muted">{plural(r.versions.length, 'version')}</span></button></li>)}</ul>
              <div className="pick-head"><h2>Drafts</h2></div><InlineError error={apps.error} />
              {drafts.length ? <ul>{drafts.map((d) => <li key={d.id}><button type="button" className="pick" onClick={() => setDraft(d.id)}><span>{DRAFTS[d.kind]} for {d.job.employer}</span><DraftStatus status={d.status} /></button></li>)}</ul> : <p className="muted vc-none">Start one from an application in your pipeline.</p>}</section>
            <section aria-label="Résumé" data-scroll>{id ?? items[0] ? <ResumePage key={id ?? items[0]!.id} id={id ?? items[0]!.id} /> : null}</section>
          </div>)}
        <Overlay kind="center wide" title="Add a résumé" open={adding !== null} onClose={() => setAdding(null)}>{adding ? <AddResume /> : null}</Overlay>
      </>
    )}</Loaded>
  );
}
function TextFile({ onText }: { onText: (text: string) => void }) {
  return <input type="file" accept=".md,.txt,text/plain,text/markdown" aria-label="Choose a text file" onChange={(e) => { const file = e.target.files?.[0]; if (file) void file.text().then(onText); }} />;
}
function AddResume() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const save = useMutation({ mutationFn: () => career.createResume({ name: name.trim(), content_md: text }), onSuccess: async (r) => { await client.invalidateQueries({ queryKey: ['career'] }); toast('Résumé saved'); void navigate(`/vector/documents/${r.id}`); } });
  const why = !name.trim() ? 'Give it a name' : !text.trim() ? 'Paste the résumé text' : save.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(); }}>
      <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Text" hint="Plain text or Markdown. Lines that start with a dash become claims. It stays on this computer."><textarea className="input" rows={14} value={text} onChange={(e) => setText(e.target.value)} /></Field><TextFile onText={setText} />
      <InlineError error={save.error} /><div><Button type="submit" variant="primary" why={why}>Save résumé</Button></div>
    </form>
  );
}
function ResumePage({ id }: { id: string }) {
  const resume = useQuery(cq.resume(id));
  return <Loaded query={resume} lines={9}>{(r) => <Body resume={r} />}</Loaded>;
}
function Body({ resume }: { resume: Resume }) {
  const [editing, setEditing] = useState(false);
  useSubject('resume', resume.id, `the résumé "${resume.name}"`);
  const { claims } = resume.current;
  const open = claims.filter((c) => c.status === 'unconfirmed').length;
  return (
    <div className="page">
      <header className="page-head"><div><h2 className="vc-title">{resume.name}</h2><p>Version {resume.versions.length}, {date(resume.versions[0]?.created_at)}. {claims.length ? open ? `${plural(open, 'claim')} still to confirm.` : 'Every claim is confirmed.' : 'It has no bullet lines, so there are no claims.'}</p></div>{editing ? null : <Button onClick={() => setEditing(true)}>Write a new version</Button>}</header>
      {editing ? <NewVersion resume={resume} close={() => setEditing(false)} /> : (
        <div className="vc-resume"><section aria-label="Text" className="panel pad"><Markdown>{resume.current.content_md}</Markdown></section>
          <section className="stack"><h2>Claims</h2>{claims.length ? <div className="vc-claims-done"><div className="vc-meter" aria-hidden><i style={{ width: `${((claims.length - open) / claims.length) * 100}%` }} /></div><p>{claims.length - open} of {claims.length} confirmed</p></div> : null}<p className="muted">Confirm only what is true and what you could explain in an interview.</p>{claims.length ? <ul className="list">{claims.map((c) => <ClaimRow key={c.id} claim={c} />)}</ul> : null}
            <details><summary>All versions</summary><ul className="list">{resume.versions.map((v) => <li key={v.id} style={{ padding: '8px 0' }}>Version {v.number}, {date(v.created_at)}<span className="muted vc-sub">{v.reason}</span></li>)}</ul></details></section></div>)}
    </div>
  );
}
function ClaimRow({ claim }: { claim: Claim }) {
  const client = useQueryClient();
  const evidence = useQuery(cq.evidence());
  const save = useMutation({ mutationFn: (body: { status: Claim['status']; evidence_ids: string[] }) => career.saveClaim(claim.id, body), onSuccess: () => client.invalidateQueries({ queryKey: ['career'] }), onError: toastError });
  const items = evidence.data?.items ?? [];
  const linked = items.filter((e) => claim.evidence_ids.includes(e.id));
  const confirmed = claim.status === 'confirmed';
  return (
    <li className="vc-claim"><p>{claim.text}</p>
      <div className="row wrap"><Status value={claim.status === 'confirmed' ? 'confirmed' : 'unverified'} label={confirmed ? 'Confirmed by you' : 'Not confirmed'} />
        <Button small aria-label={`${confirmed ? 'Take back' : 'Confirm'}: ${claim.text}`} why={save.isPending && 'Saving'} onClick={() => save.mutate({ status: confirmed ? 'unconfirmed' : 'confirmed', evidence_ids: claim.evidence_ids })}>{confirmed ? 'Take back' : 'Confirm'}</Button>
        {items.length > linked.length ? <select className="input vc-link-evidence" aria-label={`Link evidence to: ${claim.text}`} value="" onChange={(e) => save.mutate({ status: claim.status, evidence_ids: [...claim.evidence_ids, e.target.value] })}><option value="">Link evidence…</option>{items.filter((e) => !linked.includes(e)).map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</select> : null}</div>
      {linked.map((e) => <p key={e.id} className="muted">Shown by {e.title}{e.confirmed_at ? '' : ' (not confirmed)'}. <button type="button" className="link" onClick={() => save.mutate({ status: claim.status, evidence_ids: claim.evidence_ids.filter((x) => x !== e.id) })}>Unlink</button></p>)}</li>
  );
}
function NewVersion({ resume, close }: { resume: Resume; close: () => void }) {
  const client = useQueryClient();
  const [text, setText] = useState(resume.current.content_md);
  const [reason, setReason] = useState('');
  const save = useMutation({ mutationFn: () => career.addVersion(resume.id, { content_md: text, reason: reason.trim() }), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['career'] }); toast('New version saved'); close(); } });
  const why = text === resume.current.content_md ? 'The text has not changed' : !reason.trim() ? 'Say what changed' : save.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(); }}>
      <Field label="Text"><textarea className="input" rows={20} value={text} onChange={(e) => setText(e.target.value)} /></Field><Field label="What changed?" hint="The earlier version is kept. Claims with the same words stay confirmed."><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <InlineError error={save.error} /><div className="row"><Button type="submit" variant="primary" why={why}>Save version</Button><Button variant="plain" onClick={close}>Cancel</Button></div>
    </form>
  );
}
/** Finds the résumé a draft started from. */
export function useBase(versionId: string | undefined) {
  const resumes = useQuery(cq.resumes());
  const owner = resumes.data?.items.find((r) => r.versions.some((v) => v.id === versionId));
  const [full] = useQueries({ queries: [{ ...cq.resume(owner?.id ?? ''), enabled: Boolean(owner) }] });
  return { name: owner?.name, text: full?.data && full.data.current.id === versionId ? full.data.current.content_md : null, newer: Boolean(full?.data && full.data.current.id !== versionId), pending: resumes.isPending || Boolean(owner && full?.isPending) };
}
