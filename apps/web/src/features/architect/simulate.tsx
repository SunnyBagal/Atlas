import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { architect, type Simulation, type Workflow } from '@/api/architect';
import { plural } from '@/ui/format';
import { Button, InlineError, Overlay } from '@/ui/kit';
import { Status } from '@/ui/status';
import { Ruler } from './ruler';

// A plan tries a step at most six times, so ten failures are "always".
const ALWAYS = 10;
type Fault = '' | 'error 1' | 'error 10' | 'timeout 1' | 'timeout 10';
const OUTCOME: Record<Simulation['outcome'], [string, string]> = { finished: ['done', 'It reaches the end'], failed: ['failed', 'It stops early'], limit: ['timeout', 'It reaches the limit of calls'] };
export function Simulate({ w, close }: { w: Workflow; close: () => void }) {
  const [faults, setFaults] = useState<Record<string, Fault>>({});
  // A fixed clock, so that the same plan always gives the same result.
  const [clock] = useState(() => new Date().toISOString());
  const run = useMutation({ mutationFn: () => architect.simulate(w.id, { clock, fail: Object.entries(faults).filter(([, f]) => f).map(([node, f]) => { const [kind, times] = f.split(' '); return { node, kind: kind as 'error' | 'timeout', times: Number(times) }; }) }) });
  const steps = w.nodes.filter((n) => n.type !== 'start' && n.type !== 'stop');
  const s = run.data;
  return (
    <Overlay open onClose={close} title={`Simulate "${w.title}"`} kind="center wide">
      <div className="stack loose">
        <p>Nothing real happens: no model, no tool and no network. Choose what should go wrong, and see if the plan still ends.</p>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!run.isPending) run.mutate(); }}>
          <ul className="lm-faults">{steps.map((n) => <li key={n.id}><label className="row spread"><span>{n.name}<span className="muted">{n.retries ? `, tries again ${plural(n.retries, 'time')}` : ', no retry'}</span></span><select className="input" value={faults[n.id] ?? ''} onChange={(e) => { setFaults({ ...faults, [n.id]: e.target.value as Fault }); run.reset(); }}><option value="">Works</option><option value="error 1">Fails once</option><option value={`error ${ALWAYS}`}>Always fails</option>{n.timeout_s === null ? null : <><option value="timeout 1">Too slow once</option><option value={`timeout ${ALWAYS}`}>Always too slow</option></>}</select></label></li>)}</ul>
          <InlineError error={run.error} /><div><Button variant="primary" type="submit" why={run.isPending && 'Simulating'}>Run the simulation</Button></div>
        </form>
        {s ? <section className="stack lm-simulated" aria-label="Simulated result"><div className="row wrap"><span className="tag">Simulated</span><Status value={OUTCOME[s.outcome][0]} label={OUTCOME[s.outcome][1]} /><span className="muted">{plural(s.calls, 'call')}</span></div><p role="status">{s.text}</p><Ruler trace={s} /><p className="muted">The times are invented, so that the steps have a shape. They say nothing about real runs.</p></section> : null}
      </div>
    </Overlay>
  );
}
