import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { type UIEvent, useRef, useState } from 'react';
import { useHotkeys } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import type { CaseDetail, CaseRow, Comparison, ToolCall } from '@/api/types';
import { duration, words } from '@/ui/format';
import { Button, Field, IconButton, InlineError, Loaded, Overlay, toast, toastError } from '@/ui/kit';
import { Grade } from './compare';
import { FAILURES, TransitionLabel } from './shared';

type Props = { comparison: Comparison; rows: CaseRow[]; caseId: string | null; onOpen: (id: string | null) => void };
export function CaseReader({ comparison, rows, caseId, onOpen }: Props) {
  const at = rows.findIndex((r) => r.case_id === caseId);
  const go = (by: number) => { const next = rows[at + by]; if (next) onOpen(next.case_id); };
  useHotkeys({ j: () => go(1), k: () => go(-1) }, { enabled: Boolean(caseId), inDialog: true });
  return (
    <Overlay kind="full" title={<span className="mono">{caseId}</span>} open={Boolean(caseId)} onClose={() => onOpen(null)}
      actions={<div className="row"><span className="muted reader-place">{at < 0 ? 'outside the current filter' : `${at + 1} of ${rows.length}`}</span><IconButton label="Previous case (k)" why={at <= 0 && 'This is the first case'} onClick={() => go(-1)}><ChevronUp /></IconButton><IconButton label="Next case (j)" why={(at < 0 || at === rows.length - 1) && 'This is the last case loaded'} onClick={() => go(1)}><ChevronDown /></IconButton></div>}>
      {caseId ? <Body key={caseId} comparison={comparison} caseId={caseId} /> : null}
    </Overlay>
  );
}
function Body({ comparison: c, caseId }: { comparison: Comparison; caseId: string }) {
  const detail = useQuery(q.caseDetail(c.id, caseId));
  return <Loaded query={detail} lines={8}>{(d) => (
    <div className="case">
      <div className="case-context">
        <p><TransitionLabel id={d.transition} /></p>
        <section><h3>Input</h3><p className="pre">{d.input ?? 'Not recorded'}</p></section>
        <section><h3>Expected: {d.expected ?? 'awaiting reference'}</h3><p className="pre">{d.expected_text ?? 'No reference text recorded'}</p></section>
        {d.failed_check ? <section className="note bad-edge"><h3>Check that failed</h3><p className="wrap-any">{d.failed_check}</p></section> : null}
        <Judgement comparison={c} detail={d} />
      </div>
      <Outputs comparison={c} detail={d} />
    </div>)}</Loaded>;
}
const lines = (text: string | null) => new Set((text ?? '').split('\n').map((l) => l.trim()).filter(Boolean));
export function Outputs({ comparison: c, detail: d }: { comparison: Comparison; detail: CaseDetail }) {
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const leader = useRef<EventTarget | null>(null);
  const sync = (event: UIEvent<HTMLDivElement>) => {
    const from = event.currentTarget;
    const to = from === left.current ? right.current : left.current;
    // The other side scrolls because we moved it; do not answer back.
    if (!to || (leader.current && leader.current !== from)) return;
    leader.current = from;
    const range = from.scrollHeight - from.clientHeight;
    to.scrollTop = range > 0 ? (from.scrollTop / range) * (to.scrollHeight - to.clientHeight) : 0;
    requestAnimationFrame(() => requestAnimationFrame(() => { leader.current = null; }));
  };
  const other = { a: lines(d.b_output), b: lines(d.a_output) };
  const side = (key: 'a' | 'b') => {
    const text = d[`${key}_output`];
    const compared = d.a_output !== null && d.b_output !== null;
    return (
      <section className="output" aria-label={`Output ${key.toUpperCase()}`}>
        <header><b>{key.toUpperCase()}</b><span className="clip grow">{c.variants[key].label}</span><Grade answer={d[key]} expected={d.expected} /><span className="muted">{d[`${key}_latency_ms`] === null ? '' : duration(d[`${key}_latency_ms`])}</span></header>
        {/* Scrollable from the keyboard. */}
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <div className="output-text" ref={key === 'a' ? left : right} onScroll={sync} tabIndex={0} role="region" aria-label={`Text of output ${key.toUpperCase()}`}>
          {text === null ? <p className="muted">No output was saved for this version.</p> : text.split('\n').map((line, i) => (compared && line.trim() && !other[key].has(line.trim()) ? <mark key={i}>{line}</mark> : <p key={i}>{line || '\u00a0'}</p>))}
        </div>
        <Tools calls={d[`tools_${key}`]} />
      </section>
    );
  };
  return <div className="outputs"><p className="muted outputs-note">Marked lines appear in only one output. Both sides scroll together.</p>{side('a')}{side('b')}</div>;
}
function Tools({ calls }: { calls: ToolCall[] | null }) {
  if (!calls) return <p className="muted tools">Tool calls were not recorded.</p>;
  return <details className="tools"><summary>{calls.length === 1 ? '1 tool call' : `${calls.length} tool calls`}</summary><ol>{calls.map((t, i) => (typeof t === 'string' ? <li key={i}><code>{t}</code></li> : <li key={i}><code>{t.name ?? 'unnamed'}</code><span className="muted">{t.status ?? 'status unknown'}, {duration(t.duration_ms)}</span></li>))}</ol></details>;
}

function Judgement({ comparison: c, detail: d }: { comparison: Comparison; detail: CaseDetail }) {
  const client = useQueryClient();
  const refresh = () => { for (const key of ['case', 'cases', 'comparison', 'comparisons']) void client.invalidateQueries({ queryKey: ['eval', key] }); };
  const categorise = useMutation({ mutationFn: (category: string) => api.categorise(c.id, d.case_id, category || null), onSuccess: () => { toast('Category saved'); refresh(); }, onError: toastError });
  const [form, setForm] = useState<{ variant: 'a' | 'b'; passed: boolean; reason: string }>({ variant: 'b', passed: true, reason: '' });
  const override = useMutation({ mutationFn: () => api.override(c.id, d.case_id, { ...form, reason: form.reason.trim() }), onSuccess: () => { toast('Override recorded'); setForm({ ...form, reason: '' }); refresh(); } });
  return (
    <>
      <Field label="Failure category"><select className="input" value={d.failure_category ?? ''} onChange={(e) => categorise.mutate(e.target.value)}><option value="">Not set</option>{d.failure_category && !FAILURES.includes(d.failure_category) ? <option>{d.failure_category}</option> : null}{FAILURES.map((f) => <option key={f}>{f}</option>)}</select></Field>
      {d.override ? <p className="note warn-edge">Your override: {d.override.variant.toUpperCase()} {d.override.passed ? 'passes' : 'fails'}. {d.override.reason}</p> : null}
      {d.reviews.length ? <section><h3>Blind reviews</h3><ul>{d.reviews.map((r, i) => <li key={i}>{words(r.verdict)}{r.note ? `: ${r.note}` : ''}</li>)}</ul></section> : null}
      <details><summary>{d.override ? 'Change the override' : 'Disagree with a grade'}</summary>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (form.reason.trim()) override.mutate(); }}>
          <p className="muted">Your judgement is kept beside the original grade. It never changes the gate.</p>
          <div className="row"><select className="input" aria-label="Version" value={form.variant} onChange={(e) => setForm({ ...form, variant: e.target.value as 'a' })}><option value="a">A</option><option value="b">B</option></select><select className="input" aria-label="Your grade" value={form.passed ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, passed: e.target.value === 'yes' })}><option value="yes">should pass</option><option value="no">should fail</option></select></div>
          <Field label="Reason"><textarea className="input" rows={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field><InlineError error={override.error} />
          <div><Button small type="submit" why={form.reason.trim() ? override.isPending && 'Saving' : 'Give a reason first'}>Record override</Button></div>
        </form></details>
    </>
  );
}
