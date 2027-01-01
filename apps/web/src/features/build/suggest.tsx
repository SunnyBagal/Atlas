import { useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { build, buildQ, type Part } from '@/api/build';
import { Button, Loading } from '@/ui/kit';
import { useAct } from './shared';

/** Asks a model for one part. Nothing changes until an item is accepted. */
export function Suggest({ product, part, label, renderItem }: { product: string; part: Part; label: string; renderItem: (after: Record<string, unknown>) => ReactNode }) {
  const all = useQuery(buildQ.suggestions(product));
  const ask = useAct(() => build.suggest(product, part));
  const decide = useAct(({ id, item, decision }: { id: string; item: string; decision: 'accept' | 'reject' }) => build.decide(id, item, decision));
  const last = all.data?.items.find((s) => s.part === part);
  const open = last?.status === 'ready' ? last.items.filter((i) => !i.decision) : [];
  const writing = last?.status === 'generating' || ask.isPending;
  return (
    <div className="stack">
      {open.length ? null : <div><Button small why={writing && 'Foundry is still writing'} onClick={() => ask.mutate(undefined)}><Sparkles />{label}</Button></div>}
      {writing ? <Loading lines={2} label="Writing suggestions" /> : null}
      {last?.status === 'failed' ? <p className="note bad-edge" role="alert">No suggestion was written. {last.reason ? `${last.reason} ` : ''}Nothing changed.</p> : null}
      {last?.status === 'ready' && last.dropped > 0 ? <p className="muted">{last.dropped === 1 ? '1 suggestion was left out because it broke a rule.' : `${last.dropped} suggestions were left out because they broke a rule.`}</p> : null}
      {last?.status === 'ready' && !last.items.length && !last.dropped ? <p className="muted">There is nothing to suggest.</p> : null}
      {open.length ? (
        <section aria-label="Suggestions" className="stack">
          <p className="muted">{last!.is_mock ? 'Written by the mock model, so this is sample text.' : `Written by ${last!.model ?? 'an unknown model'}.`} Nothing changes until you accept.</p>
          <ul className="fd-suggestions">{open.map((i) => (
            <li key={i.id}><div className="grow stack tight">{renderItem(i.after)}<p className="muted">{i.reason}</p></div>
              <div className="row"><Button small why={decide.isPending && 'Saving'} onClick={() => decide.mutate({ id: last!.id, item: i.id, decision: 'accept' })}>Accept</Button><Button small variant="plain" why={decide.isPending && 'Saving'} onClick={() => decide.mutate({ id: last!.id, item: i.id, decision: 'reject' })}>Reject</Button></div></li>
          ))}</ul>
        </section>
      ) : null}
    </div>
  );
}
