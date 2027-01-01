import type { ReactNode } from 'react';
import type { AgentSlug } from '@/api/types';
import { AgentTile } from './marks';
import './guide.css';

/** The one thing to do now on a first page: why it is first, and a direct button. */
export function Lead({ agent, when, title, why, actions, children, side, level = 2 }: { agent: AgentSlug; when: ReactNode; title: ReactNode; why?: ReactNode; actions: ReactNode; /** Facts below the reason. */ children?: ReactNode; /** The picture beside it, drawn from real data. */ side?: ReactNode; level?: 1 | 2 }) {
  const Title = level === 1 ? 'h1' : 'h2';
  return (
    <section className="ld panel" aria-label="Next">
      <div className="ld-text"><p className="ld-when"><AgentTile agent={agent} size="sm" /><span>{when}</span></p><Title>{title}</Title>{why ? <p className="ld-why">{why}</p> : null}{children}<div className="ld-do">{actions}</div></div>
      {side ? <div className="ld-side">{side}</div> : null}
    </section>
  );
}
