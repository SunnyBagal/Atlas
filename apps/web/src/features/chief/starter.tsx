import type { ReactNode } from 'react';
import { PageMark } from '@/ui/kit';

/** A page before its first record: what it is for, the first step, and how a record will look. The example is labelled and is never saved. */
export function Starter({ title, children, action, example }: { title: string; children: ReactNode; action?: ReactNode; example: ReactNode }) {
  return (
    <section className="hm-starter">
      <div className="hm-starter-text"><PageMark /><h2>{title}</h2><p>{children}</p>{action ? <div>{action}</div> : null}</div>
      <figure><figcaption>Example</figcaption><div className="hm-example panel">{example}</div></figure>
    </section>
  );
}
export const Fact = ({ name, children }: { name: string; children: ReactNode }) => <p className="hm-example-fact"><span className="muted">{name}</span><span>{children}</span></p>;
