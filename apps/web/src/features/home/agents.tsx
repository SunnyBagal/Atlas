import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { buildQ } from '@/api/build';
import { cq } from '@/api/career';
import { sq } from '@/api/content';
import { q } from '@/api/endpoints';
import { intelQ } from '@/api/intel';
import { researchQ } from '@/api/research';
import type { AgentSlug, Artifact, Home, Run } from '@/api/types';
import { AGENTS } from '@/app/agents';
import { fromNow } from '@/ui/format';
import { AgentTile } from '@/ui/marks';

type Start = { use: string; step: string; href: string };
/** What each agent is for, and the first thing to do with it. Shown only while its workspace is empty. */
const STARTS: Record<AgentSlug, Start> = {
  helm: { use: 'Plans your day around the time you have.', step: 'Set up your week', href: '/helm/today' },
  forge: { use: 'Teaches by exercises, and keeps what you can do alone apart from what you did with help.', step: 'Answer the first questions', href: '/forge/roadmap' },
  prism: { use: 'Reads papers with you, and ties every claim to the passage it came from.', step: 'Add a first paper', href: '/prism' },
  vector: { use: 'Compares jobs with work you can show.', step: 'Add your résumé', href: '/vector' },
  signal: { use: 'Turns what you learned into posts in your own voice.', step: 'Save a first idea', href: '/signal' },
  foundry: { use: 'Takes a product from a brief to a release, with proof for each step.', step: 'Write a first brief', href: '/foundry' },
  radar: { use: 'Looks at what already exists before you build it.', step: 'Write down a decision', href: '/radar' },
  lens: { use: 'Compares two versions on saved cases, and applies the rule you set before.', step: 'Add your cases', href: '/lens/datasets' },
  loom: { use: 'Shows how your agents ran, and changes their setup one step at a time.', step: 'See how your agents are set up', href: '/loom' },
};
const none = (query: { data?: { items: unknown[] } }) => (query.data ? query.data.items.length === 0 : undefined);
/** Whether a workspace has anything in it. undefined means that is not known, and then nothing is claimed. */
function useEmpty(firstRun: boolean | undefined): Partial<Record<AgentSlug, boolean | undefined>> {
  const quiet = { retry: false, staleTime: 60_000 } as const;
  const diagnostic = useQuery({ ...q.diagnostic(), ...quiet });
  return {
    helm: firstRun, forge: diagnostic.data ? !diagnostic.data.completed_at : undefined,
    prism: none(useQuery({ ...researchQ.papers(), ...quiet })), vector: none(useQuery({ ...cq.resumes(), ...quiet })), signal: none(useQuery({ ...sq.ideas(), ...quiet })),
    foundry: none(useQuery({ ...buildQ.products(), ...quiet })), radar: none(useQuery({ ...intelQ.decisions(), ...quiet })), lens: none(useQuery({ ...q.comparisons(), ...quiet })),
  };
}

type Props = { actions: Home['next_actions']; runs: Run[]; artifacts: Artifact[]; firstRun: boolean | undefined; /** Already the main action of the page. */ shown: string | null };
export function Agents({ actions, runs, artifacts, firstRun, shown }: Props) {
  const empty = useEmpty(firstRun);
  const fresh = Object.values(empty).filter((v) => v === true).length;
  return (
    <section className="hq-agents" aria-labelledby="hq-agents">
      <h2 id="hq-agents">{fresh > 4 ? 'What each agent is for' : 'Your agents'}</h2>
      <ul>{AGENTS.map((a) => {
        const action = actions.find((x) => x.agent === a.slug && !x.href.startsWith('/approvals') && x.title !== shown);
        const running = runs.find((r) => r.agent === a.slug && (r.status === 'running' || r.status === 'queued'));
        const last = [...runs.filter((r) => r.agent === a.slug).map((r) => ({ title: r.title, at: r.created_at })), ...artifacts.filter((x) => x.agent === a.slug).map((x) => ({ title: x.title, at: x.created_at }))].toSorted((x, y) => y.at.localeCompare(x.at))[0];
        const start = STARTS[a.slug];
        // Loom has nothing of its own to fill, so it is new while most others are.
        const isNew = a.slug === 'loom' ? fresh > 4 && !last : empty[a.slug] === true;
        const body = running ? <span className="hq-state">Working on "{running.title}"</span>
          : isNew ? <><span className="hq-state muted">{start.use}</span><span className="hq-step">{start.step}<ArrowRight aria-hidden /></span></>
            : action ? <><span className="hq-step">{action.title}<ArrowRight aria-hidden /></span><span className="hq-state muted">{action.detail}</span></>
              : <span className="hq-state muted">{last ? <>Last: {last.title}, {fromNow(last.at)}</> : start.use}</span>;
        return (
          <li key={a.slug} data-agent={a.slug}><Link to={running ? `/${a.slug}` : isNew ? start.href : (action?.href ?? `/${a.slug}`)} data-calls={Boolean(action || isNew)}>
            <AgentTile agent={a.slug} /><span className="hq-agent"><span className="hq-name"><strong>{a.name}</strong> <span className="muted">{a.title}</span></span>{body}</span>
          </Link></li>
        );
      })}</ul>
    </section>
  );
}
