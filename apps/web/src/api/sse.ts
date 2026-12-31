import { ApiError, send } from './client';
import type { RunEvent, RunStatus } from './types';

export const TERMINAL: ReadonlySet<RunStatus> = new Set(['succeeded', 'failed', 'cancelled']);

/** Incremental text/event-stream parser. Feed chunks, get complete events. */
export function createParser(emit: (event: { id: string | null; event: string; data: string }) => void) {
  let buffer = '';
  let id: string | null = null;
  let event = '';
  let data: string[] = [];
  return (chunk: string) => {
    buffer += chunk;
    // Hold back a trailing \r: it may be the first half of \r\n.
    const lines = buffer.split(/\r\n|\n|\r(?!$)/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line === '') {
        if (data.length) emit({ id, event: event || 'message', data: data.join('\n') });
        event = '';
        data = [];
        continue;
      }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'id') id = value;
      else if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
  };
}

type Options = {
  signal: AbortSignal;
  onEvent: (event: RunEvent) => void;
  onConnection?: (state: 'live' | 'reconnecting') => void;
  /** Injectable for tests. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  maxRetries?: number;
};

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });

/**
 * Follows a run to its terminal status. A dropped connection resumes from the last sequence number
 * seen, and events the server repeats are skipped.
 */
export async function followRun(runId: string, { signal, onEvent, onConnection, wait = sleep, maxRetries = 6 }: Options): Promise<void> {
  let last = -1;
  let failures = 0;
  while (!signal.aborted) {
    let finished = false;
    try {
      const headers: Record<string, string> = { Accept: 'text/event-stream' };
      if (last >= 0) headers['Last-Event-ID'] = String(last);
      const res = await send('GET', `/runs/${runId}/events`, { headers, signal });
      if (!res.body) throw new ApiError(0, 'network', 'The event stream was empty.');
      onConnection?.('live');
      const parse = createParser((raw) => {
        let payload: Record<string, unknown>;
        // One unreadable frame is skipped. Reconnecting would only fetch it again.
        try { payload = JSON.parse(raw.data) as Record<string, unknown>; } catch { return; }
        const seq = Number(raw.id ?? payload.seq);
        if (seq <= last) return;
        last = seq;
        failures = 0;
        const event = { ...payload, seq, type: raw.event } as RunEvent;
        onEvent(event);
        if (event.type === 'status' && TERMINAL.has(event.status)) finished = true;
      });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parse(decoder.decode(value, { stream: true }));
        if (finished) { void reader.cancel(); break; }
      }
      parse(decoder.decode());
    } catch (error) {
      if (signal.aborted) return;
      // The server gave a definite answer (missing run, no access): retrying cannot help.
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) throw error;
    }
    if (finished || signal.aborted) return;
    failures += 1;
    if (failures > maxRetries) throw new ApiError(0, 'network', 'Lost the live connection to this run.');
    onConnection?.('reconnecting');
    await wait(Math.min(500 * 2 ** (failures - 1), 8000), signal);
  }
}
