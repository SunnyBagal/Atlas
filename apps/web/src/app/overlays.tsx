import { useMutation, useQuery } from '@tanstack/react-query';
import { Copy, Download } from 'lucide-react';
import { TERMINAL } from '@/api/sse';
import { api, q } from '@/api/endpoints';
import type { Artifact } from '@/api/types';
import { bytes, cost, dateTime, duration, integer } from '@/ui/format';
import { Button, IconButton, InlineError, Loaded, Overlay, toast, toastError } from '@/ui/kit';
import { Code, Markdown } from '@/ui/markdown';
import { Status } from '@/ui/status';
import { agentName } from './agents';
import { useParam, useRunStream } from './hooks';

export function RunDrawer() {
  const [id, setId] = useParam('run');
  return <Overlay kind="sheet" title="Run" open={Boolean(id)} onClose={() => setId(null)}>{id ? <RunBody id={id} open={setId} /> : null}</Overlay>;
}
function RunBody({ id, open }: { id: string; open: (id: string) => void }) {
  const run = useQuery(q.run(id));
  const stream = useRunStream(id);
  const [, openArtifact] = useParam('artifact');
  const cancel = useMutation({ mutationFn: api.cancelRun, onSuccess: () => toast('Stop requested. The run ends at its next step.'), onError: toastError });
  const retry = useMutation({ mutationFn: api.retryRun, onSuccess: (next) => open(next.id), onError: toastError });
  const steps = stream.events.filter((e) => e.type === 'step' || e.type === 'tool' || (e.type === 'error' && !run.data?.error));
  return (
    <Loaded query={run}>{(r) => {
      const status = stream.status ?? r.status;
      const live = !TERMINAL.has(status);
      return (
        <div className="stack loose">
          <div className="stack">
            <h3>{r.title}</h3>
            <div className="row spread"><Status value={status} />
              {live ? <Button small onClick={() => cancel.mutate(id)}>Stop run</Button> : <Button small onClick={() => retry.mutate(id)} why={status === 'succeeded' ? 'This run succeeded, so there is nothing to retry' : null}>Retry</Button>}
            </div>
            {r.is_mock ? <p className="note warn-edge">Mock model. The text below was not written by a real model.</p> : null}
            {r.error ? <p className="note bad-edge">{r.error.message}</p> : null}
          </div>
          <dl className="kv">
            <dt>Agent</dt><dd>{agentName(r.agent)}</dd>
            <dt>Model</dt><dd>{r.model ? `${r.model} (${r.provider})` : 'none used'}</dd>
            <dt>Started</dt><dd>{dateTime(r.started_at, 'not yet')}</dd>
            <dt>Took</dt><dd>{live ? 'still running' : duration(r.duration_ms)}</dd>
            <dt>Calls</dt><dd>{integer(r.usage.calls)}</dd>
            <dt>Tokens</dt><dd>{integer(r.usage.input_tokens)} in, {integer(r.usage.output_tokens)} out</dd>
            <dt>Cost</dt><dd>{cost(r.usage.cost_usd)}</dd>
          </dl>
          <section className="stack">
            <h3>Trace{stream.connection === 'reconnecting' ? <span className="muted">, reconnecting</span> : ''}</h3>
            <InlineError error={stream.error} />
            {steps.length ? <ol className="trace">{steps.map((e) => (
              <li key={e.seq}>
                {e.type === 'step' ? <><Status value={e.state === 'started' ? 'running' : e.state} label={e.label} /><span className="muted">{e.duration_ms === undefined ? '' : duration(e.duration_ms)}</span></>
                  : e.type === 'tool' ? <div className="stack tight"><Status value={e.state === 'started' ? 'running' : e.state} label={e.name} />{e.input_summary ? <span className="muted">{e.input_summary}</span> : null}{e.output_summary ? <span className="muted">{e.output_summary}</span> : null}</div>
                    : e.type === 'error' ? <span className="bad">{e.message}</span> : null}
              </li>))}</ol> : <p className="muted">{live ? 'No steps yet.' : 'This run recorded no steps.'}</p>}
          </section>
          {r.result?.summary || stream.text ? <section className="stack"><h3>Output</h3><Markdown>{r.result?.summary || stream.text}</Markdown></section> : null}
          {r.result?.findings.length ? <section className="stack"><h3>Findings</h3><ul className="list">{r.result.findings.map((f) => <li key={f.text} style={{ padding: '6px 0' }}>{f.text}<span className="muted"> {f.evidence_ids.length ? f.evidence_ids.map((x) => r.result!.evidence.find((e) => e.id === x)?.label ?? x).join(', ') : 'No evidence attached'}</span></li>)}</ul></section> : null}
          {r.result?.uncertainties.length ? <section className="stack"><h3>Uncertain</h3><ul>{r.result.uncertainties.map((u) => <li key={u}>{u}</li>)}</ul></section> : null}
          {r.result?.artifact_ids.length ? <section className="row wrap">{r.result.artifact_ids.map((a, i) => <Button small key={a} onClick={() => openArtifact(a)}>Open artifact {i + 1}</Button>)}</section> : null}
        </div>
      );
    }}</Loaded>
  );
}

export function saveFile(name: string, content: string, mime: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: mime }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
const extension = (mime: string) => (mime.includes('markdown') ? 'md' : mime.includes('json') ? 'json' : mime.includes('csv') ? 'csv' : 'txt');

export function ArtifactViewer() {
  const [id, setId] = useParam('artifact');
  const artifact = useQuery({ ...q.artifact(id ?? ''), enabled: Boolean(id) });
  const content = useQuery({ ...q.artifactContent(id ?? ''), enabled: Boolean(id) });
  const name = artifact.data ? `${artifact.data.title}.${extension(artifact.data.mime)}` : 'artifact.txt';
  return (
    <Overlay kind="center wide" title={artifact.data?.title ?? 'Artifact'} open={Boolean(id)} onClose={() => setId(null)}
      actions={content.data === undefined ? null : <>
        <IconButton label="Copy text" onClick={() => void navigator.clipboard.writeText(content.data).then(() => toast('Copied'), toastError)}><Copy /></IconButton>
        <IconButton label="Download" onClick={() => saveFile(name, content.data, artifact.data?.mime ?? 'text/plain')}><Download /></IconButton></>}>
      <div className="stack">
        <Loaded query={artifact} lines={1}>{(a) => <ArtifactFacts artifact={a} />}</Loaded>
        <Loaded query={content}>{(text) => (artifact.data?.mime.includes('markdown') ? <Markdown>{text}</Markdown> : <Code code={text} plain label="Artifact content" />)}</Loaded>
      </div>
    </Overlay>
  );
}
function ArtifactFacts({ artifact: a }: { artifact: Artifact }) {
  return <p className="muted wrap-any">{agentName(a.agent)}, {dateTime(a.created_at)}, {bytes(a.size)}{a.is_demo ? ', synthetic data' : ''}. SHA-256 <code>{a.sha256.slice(0, 16)}</code></p>;
}

const shortcuts: [string, [string, string][]][] = [
  ['Anywhere', [['⌘ K', 'Search and commands'], ['?', 'This list'], ['[  ]', 'Previous and next tab'], ['\\', 'Narrow or widen the rail'], ['i', 'Open or close the assistant'], ['Esc', 'Close what is on top']]],
  ['Code Lab', [['⌘ ↵', 'Run visible tests'], ['⌘ ⇧ ↵', 'Submit with hidden tests'], ['Esc, Tab', 'Leave the editor']]],
  ['Skill map', [['← →', 'Follow prerequisites'], ['↑ ↓', 'Move within a level']]],
  ['Forge review', [['1 to 4', 'Rate after the answer is shown']]],
  ['Compare', [['j  k', 'Next and previous case'], ['Enter', 'Open the case']]],
  ['Blind review', [['1  2', 'Left or right is better'], ['3  4', 'Tie or uncertain']]],
  ['Helm', [['r', 'Plan the day again'], ['p  n', 'Previous or next day'], ['↑ ↓', 'Move a schedule block 15 minutes'], ['⇧ ↑ ↓', 'Change the length of a block'], ['l', 'Lock or unlock a block'], ['⌘ ↵', 'Read the lines in the inbox']]],
  ['Vector', [['j  k', 'Next or previous job or change'], ['n', 'Add jobs'], ['w', 'Why this match'], ['⇧ ← →', 'Move an application'], ['u', 'Undo the last move'], ['a  r', 'Accept or reject a change'], ['⌘ ↵', 'Submit an interview answer']]],
  ['Loom', [['n', 'New proposal'], ['j  k', 'Next or previous run'], ['l', 'Diagram or list'], ['← → ↑ ↓', 'Move a step of the diagram'], ['e', 'Edit the draft'], ['s', 'One column or side by side']]],
  ['Radar', [['n', 'New decision, page, import or trial'], ['d', 'Show only differences']]],
  ['Signal', [['n', 'New idea, draft or plan'], ['j  k', 'Next or previous idea'], ['⌘ S', 'Save the text and check it'], ['⌘ ↵', 'Split a post at the cursor'], ['↑ ↓', 'Move a post, on its number'], ['a  r', 'Accept a suggestion or keep yours'], ['u', 'Undo the last suggestion'], ['⇧ ← → ↑ ↓', 'Move a plan by a day or a week']]],
];
export function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Overlay kind="center wide" scrolls title="Keyboard shortcuts" open={open} onClose={onClose}>
      <p className="muted" style={{ marginBottom: 16 }}>Single keys work when you are not typing in a field. On Windows and Linux, use Ctrl for ⌘.</p>
      <div className="shortcut-grid">{shortcuts.map(([place, keys]) => (
        <section key={place}><h3>{place}</h3><dl>{keys.map(([key, what]) => <div key={key}><dt><kbd>{key}</kbd></dt><dd>{what}</dd></div>)}</dl></section>))}
      </div>
    </Overlay>
  );
}
