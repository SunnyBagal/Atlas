import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router';
import { ApiError } from '@/api/client';
import { followRun, TERMINAL } from '@/api/sse';
import type { Run, RunEvent, RunStatus } from '@/api/types';

export function useMedia(text: string): boolean {
  const subscribe = useCallback((fn: () => void) => { const m = matchMedia(text); m.addEventListener('change', fn); return () => m.removeEventListener('change', fn); }, [text]);
  return useSyncExternalStore(subscribe, () => matchMedia(text).matches);
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
/** Single-key shortcuts. They stay quiet while you type, and while a dialog is open unless it asks for them. */
export function useHotkeys(keys: Record<string, (event: KeyboardEvent) => void>, options: { enabled?: boolean; inDialog?: boolean } = {}) {
  const { enabled = true, inDialog = false } = options;
  const latest = useRef(keys);
  useEffect(() => { latest.current = keys; });
  useEffect(() => {
    if (!enabled) return;
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      if (!inDialog && document.querySelector('[role="dialog"]')) return;
      const action = latest.current[event.key];
      if (action) { event.preventDefault(); action(event); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [enabled, inDialog]);
}

/** One query parameter as state. Opening adds a history entry, so Back closes it. */
export function useParam(name: string): [string | null, (value: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const set = useCallback((value: string | null) => setParams((old) => { const next = new URLSearchParams(old); if (value === null) next.delete(name); else next.set(name, value); return next; }, { replace: value === null }), [name, setParams]);
  return [params.get(name), set];
}

export function useStored<V extends string>(key: string, initial: V): [V, (value: V) => void] {
  const [value, setValue] = useState<V>(() => (localStorage.getItem(key) as V | null) ?? initial);
  return [value, useCallback((next: V) => { localStorage.setItem(key, next); setValue(next); }, [key])];
}

export type Subject = { kind: string; id: string; label: string };
let subject: Subject | null = null;
const listeners = new Set<() => void>();
const setSubject = (next: Subject | null) => { subject = next; for (const fn of listeners) fn(); };
/** Tells the assistant what the open page is about. */
export function useSubject(kind: string, id: string | undefined, label: string | undefined) {
  useEffect(() => {
    if (!id || !label) return;
    setSubject({ kind, id, label });
    return () => setSubject(null);
  }, [kind, id, label]);
}
export const useCurrentSubject = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => subject);

export type RunStream = { events: RunEvent[]; text: string; status: RunStatus | null; connection: 'live' | 'reconnecting' | 'closed'; error: ApiError | null };
const idle: RunStream = { events: [], text: '', status: null, connection: 'closed', error: null };
export function useRunStream(runId: string | null): RunStream {
  const client = useQueryClient();
  const [state, setState] = useState<{ id: string | null; stream: RunStream }>({ id: null, stream: idle });
  useEffect(() => {
    if (!runId) return;
    const abort = new AbortController();
    const update = (change: (old: RunStream) => RunStream) => setState((s) => ({ id: runId, stream: change(s.id === runId ? s.stream : idle) }));
    update(() => ({ ...idle, connection: 'live' }));
    followRun(runId, {
      signal: abort.signal,
      onConnection: (connection) => update((s) => ({ ...s, connection })),
      onEvent: (event) => {
        update((s) => ({ ...s, events: [...s.events, event], text: event.type === 'delta' ? s.text + event.text : s.text, status: event.type === 'status' ? event.status : s.status }));
        if (event.type === 'status' && TERMINAL.has(event.status)) {
          // Kept even if the page closes before the refresh below ends, so that a finished run is not shown as running.
          client.setQueryData<Run>(['run', runId], (run) => run && { ...run, status: event.status });
          for (const queryKey of [['run', runId], ['runs'], ['messages'], ['home'], ['usage'], ['notifications'], ['approvals'], ['handoffs'], ['career'], ['chief'], ['content'], ['build'], ['research'], ['intel'], ['architect']]) void client.invalidateQueries({ queryKey });
        }
      },
    }).then(() => update((s) => ({ ...s, connection: 'closed' })), (error: unknown) => update((s) => ({ ...s, connection: 'closed', error: error instanceof ApiError ? error : new ApiError(0, 'unknown', String(error)) })));
    return () => abort.abort();
  }, [runId, client]);
  return state.id === runId ? state.stream : idle;
}
