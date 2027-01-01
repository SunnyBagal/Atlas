import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useParam } from '@/app/hooks';
import { Button, InlineError, PageMark } from './kit';
import './guide.css';

/** Answers stay in this browser tab until they are saved, so Back, a reload or a look at another page loses nothing. */
export function useKept<D extends object>(key: string, empty: D) {
  const [draft, setDraft] = useState<D>(() => { try { return { ...empty, ...(JSON.parse(sessionStorage.getItem(key) ?? '{}') as Partial<D>) }; } catch { return empty; } });
  useEffect(() => { sessionStorage.setItem(key, JSON.stringify(draft)); }, [key, draft]);
  return [draft, (patch: Partial<D>) => setDraft((old) => ({ ...old, ...patch })), () => sessionStorage.removeItem(key)] as const;
}
export type GuideStep = {
  id: string; /** One or two words for the line of steps. */ name: string; title: string; note: ReactNode; body: ReactNode;
  /** What is missing before the next step, in words for the button. */ missing?: string | null | false;
  /** Nothing is written and nothing has to be: the button says "Skip this". */ skips?: boolean;
};
/** A first visit: one question at a time, and beside it what the answers build. Nothing is saved before the end. */
export function Guide({ steps, renderPicture, intro, finish, pending, error, save }: {
  steps: GuideStep[]; /** What the answers build. It gets the open step, so that it can point at its part. */ renderPicture: (step: string) => ReactNode;
  /** One sentence above the first question: what this agent does. */ intro: ReactNode; /** The words of the last button. */ finish: string; pending: boolean; error: unknown; save: () => void;
}) {
  const [asked, setAsked] = useParam('step');
  const surface = useRef<HTMLFormElement>(null);
  // An address can name a step whose earlier answers are missing. Then the first open question comes first.
  const wanted = Math.max(0, steps.findIndex((s) => s.id === asked));
  const blocked = steps.findIndex((s) => s.missing);
  const index = blocked >= 0 && blocked < wanted ? blocked : wanted;
  const step = steps[index]!;
  const last = index === steps.length - 1;
  const [from, setFrom] = useState(index);
  const go = (to: number) => { setFrom(index); setAsked(steps[to]!.id); };
  const seen = useRef(step.id);
  useEffect(() => {
    if (seen.current === step.id) return;
    seen.current = step.id;
    (surface.current?.querySelector<HTMLElement>('.gd-question .input') ?? surface.current?.querySelector('h1'))?.focus({ preventScroll: true });
    const page = surface.current?.closest('main');
    if (page) page.scrollTop = 0;
  }, [step.id]);
  const why = step.missing || null;
  const next = () => { if (why || pending) return; if (last) save(); else go(index + 1); };
  return (
    <form ref={surface} className="gd" autoComplete="off" onSubmit={(e) => { e.preventDefault(); next(); }}>
      <ol className="gd-steps" aria-label="Steps">{steps.map((s, i) => (
        <li key={s.id} data-state={i === index ? 'now' : i < index ? 'past' : 'ahead'}>
          <button type="button" aria-current={i === index ? 'step' : undefined} disabled={i > index && steps.slice(0, i).some((x) => x.missing)} onClick={() => go(i)}><span aria-hidden>{i < index ? <Check size={13} strokeWidth={3} /> : i + 1}</span>{s.name}</button>
        </li>))}</ol>
      <div className="gd-body">
        <div className="gd-side">
          <div key={step.id} className="gd-question" data-from={from > index ? 'after' : 'before'}>
            {index === 0 ? <p className="gd-intro"><PageMark /><span>{intro}</span></p> : null}
            <div><h1 tabIndex={-1}>{step.title}</h1><p className="gd-note">{step.note}</p></div>
            {step.body}
            {last ? <InlineError error={error} /> : null}
          </div>
          <div className="gd-nav">
            {index ? <Button className="lg" onClick={() => go(index - 1)}><ArrowLeft />Back</Button> : null}
            <Button type="submit" variant={step.skips ? 'default' : 'primary'} className="lg" why={pending ? 'Saving' : why} aria-describedby={why ? 'gd-why' : undefined}>{last ? finish : step.skips ? 'Skip this' : <>Next<ArrowRight /></>}</Button>
            {why ? <p id="gd-why" className="muted">{why}</p> : null}
          </div>
        </div>
        <div className="gd-picture">{renderPicture(step.id)}</div>
      </div>
      <p className="sr" role="status">{`Step ${index + 1} of ${steps.length}: ${step.name}`}</p>
    </form>
  );
}
/** Texts to start from. They are labelled as examples, and the owner changes them. */
export function Examples({ label = 'Examples. Choose one and change it', items, pick }: { label?: string; items: string[]; pick: (text: string, index: number) => void }) {
  return <div className="gd-examples"><p className="muted" id="gd-examples">{label}</p><ul aria-labelledby="gd-examples">{items.map((x, i) => <li key={x}><button type="button" className="chip" onClick={() => pick(x, i)}>{x}</button></li>)}</ul></div>;
}
/** The answers once more, each with a way back to it. */
export function Answers({ items }: { items: [name: string, step: string, text: ReactNode][] }) {
  const [, go] = useParam('step');
  return <dl className="gd-answers">{items.map(([name, step, text]) => <div key={name}><dt>{name}</dt><dd className={text ? '' : 'muted'}>{text || 'not set'}</dd><dd><button type="button" className="link" onClick={() => go(step)} aria-label={`Change: ${name}`}>Change</button></dd></div>)}</dl>;
}
