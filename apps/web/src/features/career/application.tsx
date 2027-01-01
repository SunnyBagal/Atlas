import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { type Application, career, cq, type DraftKind, type Stage } from '@/api/career';
import { approvalPage } from '@/app/names';
import { useSubject } from '@/app/hooks';
import { Status } from '@/ui/status';
import { Button, Field, InlineError, Loaded, Overlay, toast, toastError } from '@/ui/kit';
import { day, DRAFTS, isFinal, SaveError, STAGE_ORDER, STAGES, today } from './shared';

export function ApplicationSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const app = useQuery(cq.application(id));
  return <Overlay kind="sheet" title={app.data ? `${app.data.job.title}, ${app.data.job.employer}` : 'Application'} open onClose={onClose}><Loaded query={app} lines={8}>{(a) => <Body app={a} />}</Loaded></Overlay>;
}
function Body({ app }: { app: Application }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const refresh = () => client.invalidateQueries({ queryKey: ['career'] });
  useSubject('application', app.id, `the application to ${app.job.employer}`);
  const undoable = app.events.some((e) => !e.undone && e.from !== null);
  const undo = useMutation({ mutationFn: () => career.undo(app.id), onSuccess: async (a) => { await refresh(); toast(`Back to ${STAGES[a.status]}`); }, onError: toastError });
  return (
    <div className="stack loose">
      <section className="stack"><div className="row spread"><p className="vc-stage">{STAGES[app.status]}</p><Button small onClick={() => void navigate(`/vector/opportunities/${app.job.id}`)}>Open the job</Button></div>
        {isFinal(app.status) ? <p className="muted">This is a final stage. Undo the last step if it was a mistake.</p> : <Move key={app.status} app={app} refresh={refresh} />}</section>
      <Notes key={app.version} app={app} refresh={refresh} />
      <Drafts app={app} />
      <section className="stack"><div className="row spread"><h3>History</h3><Button small why={undoable ? undo.isPending && 'Undoing' : 'There is no step to undo'} onClick={() => undo.mutate()}><Undo2 />Undo last step</Button></div>
        <ol className="list vc-history">{app.events.toReversed().map((e) => <li key={e.id}><span className={e.undone ? 'muted' : ''}>{e.undone ? <s>{STAGES[e.to]}</s> : STAGES[e.to]}{e.undone ? ', undone' : ''}{e.note ? <span className="muted vc-sub">{e.note}</span> : null}</span><span className="muted">{day(e.on)}</span></li>)}</ol></section>
      <Share app={app} />
    </div>
  );
}
function Move({ app, refresh }: { app: Application; refresh: () => Promise<void> }) {
  const [to, setTo] = useState<Stage>(STAGE_ORDER[STAGE_ORDER.indexOf(app.status) + 1]!);
  const [on, setOn] = useState(today());
  const [note, setNote] = useState('');
  const move = useMutation({ mutationFn: () => career.move(app.id, { to, on, note }), onSuccess: async (a) => { await refresh(); toast(`Moved to ${STAGES[a.status]}`); } });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (on && !move.isPending) move.mutate(); }}>
      <div className="vc-form two"><Field label="Move to"><select className="input" value={to} onChange={(e) => setTo(e.target.value as Stage)}>{STAGE_ORDER.filter((s) => s !== app.status).map((s) => <option key={s} value={s}>{STAGES[s]}</option>)}</select></Field><Field label="Date"><input className="input" type="date" required max={today()} value={on} onChange={(e) => setOn(e.target.value)} /></Field></div>
      <Field label="Note" hint={to === 'applied' ? 'Atlas did not send anything. Record this after you applied yourself.' : undefined}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <InlineError error={move.error} /><div><Button type="submit" variant="primary" why={on ? move.isPending && 'Saving' : 'Choose the date'}>{to === 'applied' ? 'I applied' : `Move to ${STAGES[to]}`}</Button></div>
    </form>
  );
}
function Notes({ app, refresh }: { app: Application; refresh: () => Promise<void> }) {
  const [date, setDate] = useState(app.follow_up_on ?? '');
  const [notes, setNotes] = useState(app.notes);
  const changed = date !== (app.follow_up_on ?? '') || notes !== app.notes;
  const save = useMutation({ mutationFn: () => career.saveApplication(app.id, { version: app.version, follow_up_on: date || null, notes }), onSuccess: async () => { await refresh(); toast('Saved'); } });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (changed && !save.isPending) save.mutate(); }}>
      <Field label="Follow up on"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="Private notes"><textarea className="input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <SaveError error={save.error} reload={() => { save.reset(); void refresh(); }} /><div><Button type="submit" why={changed ? save.isPending && 'Saving' : 'No unsaved changes'}>Save</Button></div>
    </form>
  );
}
function Drafts({ app }: { app: Application }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const resumes = useQuery(cq.resumes());
  const [kind, setKind] = useState<DraftKind>('resume');
  const [chosen, setChosen] = useState<string | null>(null);
  const [instructions, setInstructions] = useState('');
  const items = resumes.data?.items ?? [];
  const resume = chosen ?? items[0]?.id;
  const create = useMutation({ mutationFn: () => career.createDraft(app.id, { kind, resume_id: resume!, instructions: instructions.trim() || undefined }), onSuccess: ({ draft }) => { void client.invalidateQueries({ queryKey: ['career', 'application'] }); void navigate(`/vector/documents?draft=${draft.id}`); } });
  return (
    <section className="stack"><h3>Drafts</h3>
      {app.drafts.length ? <ul className="list">{app.drafts.map((d) => <li key={d.id}><button type="button" className="line-link" onClick={() => void navigate(`/vector/documents?draft=${d.id}`)}><span>{DRAFTS[d.kind]}</span><DraftStatus status={d.status} /></button></li>)}</ul> : null}
      <InlineError error={resumes.error} />
      {resumes.data && !items.length ? <p className="muted">A draft starts from your résumé. <button type="button" className="link" onClick={() => void navigate('/vector/documents?add=1')}>Add one</button></p> : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (resume && !create.isPending) create.mutate(); }}>
          <div className="vc-form two"><Field label="Write a"><select className="input" value={kind} onChange={(e) => setKind(e.target.value as DraftKind)}>{Object.entries(DRAFTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field><Field label="Based on"><select className="input" value={resume ?? ''} onChange={(e) => setChosen(e.target.value)}>{items.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field></div>
          <Field label="What to stress" hint="Optional"><input className="input" value={instructions} onChange={(e) => setInstructions(e.target.value)} /></Field>
          <InlineError error={create.error} /><div><Button type="submit" why={resume ? create.isPending && 'Starting' : 'Loading your résumés'}>Write a draft</Button></div>
        </form>)}
    </section>
  );
}
export const DraftStatus = ({ status }: { status: string }) => <Status value={{ generating: 'running', review: 'needs_approval', final: 'done', failed: 'failed' }[status] ?? status} label={{ generating: 'Being written', review: 'Needs your review', final: 'Final', failed: 'Failed' }[status]} />;
function Share({ app }: { app: Application }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [note, setNote] = useState('');
  const share = useMutation({ mutationFn: () => career.share(app.id, note.trim()), onSuccess: () => { setNote(''); for (const key of ['approvals', 'handoffs', 'notifications', 'home']) void client.invalidateQueries({ queryKey: [key] }); } });
  return (
    <section className="stack"><h3>Share with Helm</h3><p className="muted">Helm can plan the follow-up. It gets the job, stage and dates, but not your notes, pay or résumé.</p>
      {share.isSuccess ? <p className="note">Waiting for your approval. <button type="button" className="link" onClick={() => void navigate(approvalPage(share.data?.approval_id))}>Review the request</button></p> : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (note.trim() && !share.isPending) share.mutate(); }}><Field label="What should Helm do?"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field><InlineError error={share.error} /><div><Button type="submit" why={note.trim() ? share.isPending && 'Asking' : 'Say what Helm should do'}>Ask to share</Button></div></form>)}
    </section>
  );
}
