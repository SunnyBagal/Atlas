import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { build, buildQ } from '@/api/build';
import { intelQ } from '@/api/intel';
import type { AgentSlug, Artifact } from '@/api/types';
import { Button, InlineError, toastError } from '@/ui/kit';
import { agentName } from './agents';

type Item = { handoff_id: string; from: AgentSlug; note: string; artifacts: Artifact[] };
/** Work of other agents that the owner approved for this one. It is named, so that an approval never ends in silence. */
function SharedWork({ to, items, hint, putAway, saving }: { to: string; items: Item[]; hint: string; putAway?: (id: string) => void; saving?: string }) {
  return (
    <section className="panel pad stack" aria-label={`Shared with ${to}`}><h2>Shared with {to}</h2>
      <ul className="stack">{items.map((i) => <li key={i.handoff_id} className="row spread"><p className="wrap-any">{i.artifacts.map((a) => <Link key={a.id} className="link" to={`/artifacts/${a.id}`}>{a.title}</Link>)} <span className="muted">from {agentName(i.from)}{i.note ? `: ${i.note}` : ''}</span></p>
        {putAway ? <Button small aria-label={`Done with ${i.artifacts[0]?.title ?? 'the shared work'}`} why={saving === i.handoff_id && 'Saving'} onClick={() => putAway(i.handoff_id)}>Done with it</Button> : null}</li>)}</ul>
      <p className="muted">{hint}</p></section>
  );
}
export function SharedWithFoundry({ hint }: { hint: string }) {
  const inbox = useQuery(buildQ.inbox());
  const client = useQueryClient();
  const done = useMutation({ mutationFn: build.putAway, onSuccess: () => client.invalidateQueries({ queryKey: ['build', 'inbox'] }), onError: toastError });
  const items = inbox.data?.items ?? [];
  if (inbox.error) return <div><InlineError error={inbox.error} /></div>;
  return items.length ? <SharedWork to="Foundry" items={items} hint={hint} putAway={(id) => done.mutate(id)} saving={done.isPending ? done.variables : undefined} /> : null;
}
export function SharedWithRadar({ hint }: { hint: string }) {
  const inbox = useQuery(intelQ.inbox());
  if (inbox.error) return <div><InlineError error={inbox.error} /></div>;
  return inbox.data?.items.length ? <SharedWork to="Radar" items={inbox.data.items} hint={hint} /> : null;
}
