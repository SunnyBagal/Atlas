import { useState } from 'react';
import { Link } from 'react-router';
import { build, type ShareTarget } from '@/api/build';
import { approvalPage } from '@/app/names';
import { Button, Field, InlineError, Overlay } from '@/ui/kit';
import { useAct } from './shared';

const TO: Record<ShareTarget, string> = { helm: 'Helm, to plan it', lens: 'Lens, to evaluate it', signal: 'Signal, to write about it', vector: 'Vector, as career evidence' };
export function Share({ kind, id, title, shipped, close }: { kind: 'work' | 'releases'; id: string; title: string; shipped: boolean; close: () => void }) {
  const [to, setTo] = useState<ShareTarget>('helm');
  const [note, setNote] = useState('');
  const act = useAct(() => build.share(kind, id, { to, note: note.trim() }), { quiet: true });
  return (
    <Overlay open onClose={close} title={`Share "${title}"`}>
      {act.isSuccess ? <div className="stack"><p>Nothing is shared yet. It waits for your approval.</p><div><Link className="btn primary" to={approvalPage(act.data?.approval_id)}>Review the request</Link></div></div> : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}>
          <Field label="Share with" hint={shipped ? undefined : 'Signal and Vector only take a shipped release'}><select className="input" value={to} onChange={(e) => setTo(e.target.value as ShareTarget)}>{(Object.keys(TO) as ShareTarget[]).filter((t) => shipped || t === 'helm' || t === 'lens').map((t) => <option key={t} value={t}>{TO[t]}</option>)}</select></Field>
          <Field label="Note (optional)" hint="It is sent with the summary"><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <p className="muted">The summary names the product and its outcome, {kind === 'work' ? 'this task with its status and criteria' : 'this release with its finished tasks and their criteria'}, the milestone, and your accepted decisions with the reasons. Folder paths, code, test output and the notes of a task stay here.</p>
          <InlineError error={act.error} /><div><Button type="submit" variant="primary">Ask for approval</Button></div>
        </form>)}
    </Overlay>
  );
}
