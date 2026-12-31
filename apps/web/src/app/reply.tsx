import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { q } from '@/api/endpoints';
import type { Message, RunResult } from '@/api/types';
import { Markdown } from '@/ui/markdown';
import { DECISIONS, Status } from '@/ui/status';

type Decision = keyof typeof DECISIONS;
type Gate = { decision: Decision; reasons: string[]; text: string; href: string | null };
/** LENS sends the stored gate as a finding: the decision on the first line, then one reason per line. */
export function gateOf(result: RunResult | null | undefined): Gate | null {
  for (const finding of result?.findings ?? []) {
    const [first = '', ...reasons] = finding.text.split('\n');
    const source = result!.evidence.find((e) => e.kind === 'comparison' && finding.evidence_ids.includes(e.id));
    if (source && Object.hasOwn(DECISIONS, first)) return { decision: first as Decision, reasons: reasons.filter(Boolean), text: finding.text, href: source.ref.startsWith('/') ? source.ref : null };
  }
  return null;
}

/** The gate comes from the scored comparison, never from the model, so it stands apart and comes first. */
export function Reply({ text, result, mock }: { text: string; result?: RunResult | null; mock?: boolean }) {
  const gate = gateOf(result);
  // The reply repeats the finding at its start.
  const rest = gate && text.startsWith(gate.text) ? text.slice(gate.text.length).trim() : text;
  return (
    <div className="message assistant">
      {gate ? (
        <section className={`reply-gate ${gate.decision}`} aria-label="Gate decision">
          <p className="reply-gate-decision"><Status value={gate.decision} label={DECISIONS[gate.decision]} /></p>
          {gate.reasons.length ? <ul>{gate.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
          <p className="muted">From the stored comparison, not from the model.{gate.href ? <> <Link className="link" to={gate.href}>Open it</Link></> : null}</p>
        </section>
      ) : null}
      {mock && !/mock/i.test(rest) ? <p className="muted">Mock model. No real model wrote this.</p> : null}
      {rest ? <Markdown>{rest}</Markdown> : null}
      {result?.uncertainties.length ? <div className="reply-uncertain muted"><p>Uncertain</p><ul>{result.uncertainties.map((u) => <li key={u}>{u}</li>)}</ul></div> : null}
    </div>
  );
}
export function StoredReply({ message: m }: { message: Message }) {
  const run = useQuery({ ...q.run(m.run_id ?? ''), enabled: Boolean(m.run_id) });
  return <Reply text={m.content} result={run.data?.result} mock={run.data?.is_mock} />;
}
