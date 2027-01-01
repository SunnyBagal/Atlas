import { useState } from 'react';
import { Link } from 'react-router';
import { build, type ShareTarget } from '@/api/build';
import { Button, Field, InlineError, Overlay } from '@/ui/kit';
import { useAct } from './shared';

const TO: Record<ShareTarget, string> = { helm: 'Helm, to plan it', lens: 'Lens, to evaluate it', signal: 'Signal, to write about it', vector: 'Vector, as career evidence' };
export function Share({ kind, id, title, shipped, close }: { kind: 'work' | 'releases'; id: string; title: string; shipped: boolean; close: () => void }) {
  const [to, setTo] = useState<ShareTarget>('helm');
  const act = useAct(() => build.share(kind, id, { to, note: '' }), { quiet: true });
  return (
    <Overlay open onClose={close} title={`Share "${title}"`}>
      {act.isSuccess ? <div className="stack"><p>Nothing is shared yet. It waits for your approval.</p><div><Link className="btn primary" to="/approvals">Review the request</Link></div></div> : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}>
          <Field label="Share with" hint={shipped ? undefined : 'Signal and Vector only take a shipped release'}><select className="input" value={to} onChange={(e) => setTo(e.target.value as ShareTarget)}>{(Object.keys(TO) as ShareTarget[]).filter((t) => shipped || t === 'helm' || t === 'lens').map((t) => <option key={t} value={t}>{TO[t]}</option>)}</select></Field>
          <p className="muted">Only a summary is shared: {kind === 'work' ? 'this task and its status' : 'the finished points of the checklist'}. Folder paths, code, test output and notes stay here. You see what is sent before you approve it.</p>
          <InlineError error={act.error} /><div><Button type="submit" variant="primary">Ask for approval</Button></div>
        </form>)}
    </Overlay>
  );
}
