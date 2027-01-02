import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, ListTree, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { TERMINAL } from '@/api/sse';
import { api, q } from '@/api/endpoints';
import type { AgentSlug } from '@/api/types';
import { Button, IconButton, InlineError, Loaded, Loading, toastError } from '@/ui/kit';
import { words } from '@/ui/format';
import { agentName } from './agents';
import { Reply, StoredReply } from './reply';
import { useCurrentSubject, useParam, useRunStream } from './hooks';

export function Inspector({ agent }: { agent: AgentSlug }) {
  const [view, setView] = useState<'assistant' | 'about'>('assistant');
  return (
    <div className="inspector-inner">
      <div className="inspector-head">
        {(['assistant', 'about'] as const).map((id) => <Button key={id} small variant="plain" aria-pressed={view === id} onClick={() => setView(id)}>{id === 'assistant' ? `Ask ${agentName(agent)}` : 'Tools and limits'}</Button>)}
      </div>
      {view === 'assistant' ? <Assistant key={agent} agent={agent} /> : <About agent={agent} />}
    </div>
  );
}

function Assistant({ agent }: { agent: AgentSlug }) {
  const client = useQueryClient();
  const subject = useCurrentSubject();
  const [, openRun] = useParam('run');
  const [draft, setDraft] = useState('');
  const [attach, setAttach] = useState(true);
  const [sentRun, setSentRun] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const sessions = useQuery(q.sessions(agent));
  const sessionId = sessions.data?.items[0]?.id;
  const messages = useQuery({ ...q.messages(sessionId ?? ''), enabled: Boolean(sessionId) });
  const items = messages.data?.items ?? [];
  // A question that ends the conversation still waits for its run, for example after a reload.
  const last = items.at(-1);
  const runId = sentRun ?? (last?.role === 'user' ? last.run_id : null);
  const run = useQuery({ ...q.run(runId ?? ''), enabled: runId !== null });
  const stream = useRunStream(runId);
  const ended = [stream.status, run.data?.status].some((s) => s && TERMINAL.has(s));
  const busy = runId !== null && !ended && !stream.error;
  const answered = items.some((m) => m.role === 'assistant' && m.run_id === runId);
  const send = useMutation({
    mutationFn: async (content: string) => {
      const id = sessionId ?? (await api.createSession(agent)).id;
      return api.sendMessage(id, { content, context: attach && subject ? { kind: subject.kind, id: subject.id } : undefined });
    },
    onSuccess: ({ run }) => { setDraft(''); setSentRun(run.id); void client.invalidateQueries({ queryKey: ['sessions', agent] }); void client.invalidateQueries({ queryKey: ['messages'] }); },
  });
  const cancel = useMutation({ mutationFn: api.cancelRun, onError: toastError });
  // Runs whenever there is something new to scroll to.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [items.length, stream.text]);
  const submit = () => { if (draft.trim() && !busy && !send.isPending) send.mutate(draft.trim()); };

  return (
    <>
      <div className="messages" aria-live="polite" aria-busy={busy}>
        {sessions.isPending ? <Loading lines={3} /> : null}
        <InlineError error={sessions.error ?? messages.error} />
        {!sessions.isPending && !items.length && !runId ? <p className="muted">Ask about the page you have open. Answers run on the model set in Settings, and each one keeps its trace.</p> : null}
        {items.map((m) => (m.role === 'user' ? <div key={m.id} className="message user"><p>{m.content}</p></div> : <StoredReply key={m.id} message={m} />))}
        {runId && !answered ? (
          <>
            {stream.text ? <Reply text={stream.text} result={stream.events.find((e) => e.type === 'result')} mock={run.data?.is_mock} /> : null}
            {busy ? <p className="muted">{stream.connection === 'reconnecting' ? 'Connection lost. Reconnecting.' : (stream.events.some((e) => e.type === 'step') ? `${agentName(agent)} is working` : 'Waiting for the worker')}</p> : null}
            {stream.status === 'cancelled' ? <p className="muted">Stopped.</p> : null}
            <InlineError error={stream.error} />
            {stream.events.map((e) => (e.type === 'error' ? <p key={e.seq} className="bad">{e.message}</p> : null))}
          </>
        ) : null}
        {runId ? <Button small variant="plain" onClick={() => openRun(runId)}><ListTree />Show the trace</Button> : null}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <InlineError error={send.error} />
        {subject ? <label className="check muted"><input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} /><span className="clip">Include {subject.label}</span></label> : null}
        <p className="muted composer-note">Answers here change nothing in your work, even if they say so.</p>
        <div className="composer-box">
          <textarea className="input" rows={3} aria-label={`Message to ${agentName(agent)}`} placeholder="Ask a question" value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
          {busy ? <IconButton small label="Stop" onClick={() => runId && cancel.mutate(runId)}><Square /></IconButton>
            : <IconButton small variant="primary" type="submit" label="Send" why={draft.trim() ? null : 'Write a message first'}><ArrowUp /></IconButton>}
        </div>
      </form>
    </>
  );
}

function About({ agent }: { agent: AgentSlug }) {
  const agents = useQuery(q.agents());
  return (
    <div className="messages">
      <Loaded query={agents}>{({ items }) => {
        const a = items.find((x) => x.slug === agent);
        if (!a) return <p className="muted">The API does not list this agent.</p>;
        return (
          <>
            <p>{a.description}</p>
            <dl className="kv">
              <dt>Model profile</dt><dd>{words(a.model_profile)}</dd>
              <dt>Prompt</dt><dd>version {a.prompt.version}, <code>{a.prompt.hash.slice(0, 10)}</code></dd>
              <dt>Per run</dt><dd>{a.budget.max_calls} calls, {a.budget.max_tokens.toLocaleString()} tokens, {a.budget.timeout_s} s</dd>
            </dl>
            <h3>Tools</h3>
            {a.tools.length ? <ul className="list">{a.tools.map((t) => <li key={t.name} style={{ padding: '8px 0' }}><code>{t.name}</code><p className="muted">{t.description}. {t.access === 'read' ? 'Reads only' : 'Writes'}{t.requires_approval ? ', after you approve' : ''}.</p></li>)}</ul> : <p className="muted">None.</p>}
          </>
        );
      }}</Loaded>
    </div>
  );
}
