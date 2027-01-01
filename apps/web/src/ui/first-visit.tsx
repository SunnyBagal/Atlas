import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { PageMark } from './kit';
import './first-visit.css';

export type Step = { title: string; text: ReactNode; /** Where this step is done. Without it the step is only described. */ to?: string; done?: boolean };
type Props = {
  /** What the owner gets, in one sentence. */
  title: ReactNode; children: ReactNode;
  /** The first step: a button, or better the field itself, so that it is done here. */
  action: ReactNode;
  /** How a finished record looks. Invented content, never saved, and always labelled. */
  example: ReactNode; label?: string;
  /** What follows, in order. */
  steps?: Step[]; stepsTitle?: string;
  /** The steps are places, not an order, so they carry no numbers. */
  unordered?: boolean;
};
/** The first page of an agent before its first record. */
export function FirstVisit({ title, children, action, example, label = 'Example', steps, stepsTitle = 'How it goes on', unordered }: Props) {
  const List = unordered ? 'ul' : 'ol';
  return (
    <div className="fv">
      <section className="fv-main">
        <div className="fv-text"><PageMark /><h1>{title}</h1><p className="fv-lead">{children}</p><div className="fv-action">{action}</div></div>
        <figure className="fv-figure"><figcaption>{label}</figcaption><div className="fv-example">{example}</div></figure>
      </section>
      {steps?.length ? (
        <section className="fv-next" aria-label={stepsTitle}><h2>{stepsTitle}</h2>
          <List>{steps.map((s, i) => <li key={s.title} data-done={s.done}>{unordered ? null : <span className="fv-number" aria-hidden>{i + 1}</span>}<div>{s.to ? <Link to={s.to}><strong>{s.title}</strong></Link> : <strong>{s.title}</strong>}<p className="muted">{s.text}{s.done ? <span className="sr"> Done.</span> : null}</p></div></li>)}</List>
        </section>
      ) : null}
    </div>
  );
}

/** The next thing to do on a page whose main object is something else, such as a board or a calendar. */
export function NextStrip({ title, children, action, tone }: { title: ReactNode; children: ReactNode; action: ReactNode; /** Something went wrong. */ tone?: 'warn' }) {
  return <section className="nx panel" data-tone={tone} aria-label="Next"><div><h2>{title}</h2><p className="muted">{children}</p></div>{action}</section>;
}
