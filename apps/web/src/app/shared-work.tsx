import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { buildQ } from '@/api/build';
import { intelQ } from '@/api/intel';
import type { AgentSlug, Artifact } from '@/api/types';
import { Button, InlineError } from '@/ui/kit';
import { agentName } from './agents';
import { useStored } from './hooks';

type Item = { handoff_id: string; from: AgentSlug; note: string; artifacts: Artifact[] };
/** Work of other agents that the owner approved for this one. It is named, so that an approval never ends in silence. */
function SharedWork({ to, items, hint, putAway }: { to: string; items: Item[]; hint: string; putAway?: (id: string) => void }) {
  return (
    <section className="panel pad stack" aria-label={`Shared with ${to}`}><h2>Shared with {to}</h2>
      <ul className="stack">{items.map((i) => <li key={i.handoff_id} className="row spread"><p className="wrap-any">{i.artifacts.map((a) => <Link key={a.id} className="link" to={`/artifacts/${a.id}`}>{a.title}</Link>)} <span className="muted">from {agentName(i.from)}{i.note ? `: ${i.note}` : ''}</span></p>
        {putAway ? <Button small aria-label={`Done with ${i.artifacts[0]?.title ?? 'the shared work'}`} onClick={() => putAway(i.handoff_id)}>Done with it</Button> : null}</li>)}</ul>
      <p className="muted">{hint}</p></section>
  );
}
/** The server does not record which work Foundry has used, so what is put away is remembered in this browser only. */
export function SharedWithFoundry({ hint }: { hint: string }) {
  const inbox = useQuery(buildQ.inbox());
  const [away, setAway] = useStored<string>('atlas.foundry.inbox_done', '');
  const gone = new Set(away.split(' '));
  const items = inbox.data?.items.filter((i) => !gone.has(i.handoff_id)) ?? [];
  if (inbox.error) return <div><InlineError error={inbox.error} /></div>;
  return items.length ? <SharedWork to="Foundry" items={items} hint={hint} putAway={(id) => setAway(`${away} ${id}`.trim())} /> : null;
}
export function SharedWithRadar({ hint }: { hint: string }) {
  const inbox = useQuery(intelQ.inbox());
  if (inbox.error) return <div><InlineError error={inbox.error} /></div>;
  return inbox.data?.items.length ? <SharedWork to="Radar" items={inbox.data.items} hint={hint} /> : null;
}
