import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type BlockInput, content, type Draft, sq } from '@/api/content';

/** A block on the page. `key` stays the same while the server gives the block its id. */
export type Local = { key: string; id?: string; text: string; alt_text: string | null };
let made = 0;
export const newBlock = (text = ''): Local => ({ key: `new-${++made}`, text, alt_text: null });
const fromDraft = (d: Draft, old: Local[] = []): Local[] => d.blocks.map((b) => ({ key: old.find((l) => l.id === b.id)?.key ?? b.id, id: b.id, text: b.text, alt_text: b.alt_text }));
const same = (local: Local[], d: Draft) => local.length === d.blocks.length && local.every((l, i) => { const b = d.blocks[i]!; return l.id === b.id && l.text === b.text && l.alt_text === b.alt_text; });

/**
 * The text being written, and its way to the server. What is typed is never replaced by an answer:
 * an answer updates the page only when nothing was typed since, or when the text in it is the same.
 */
export function useText(d: Draft) {
  const client = useQueryClient();
  const [view, setView] = useState(() => ({ basis: d, local: fromDraft(d) }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const live = useRef(view);
  const flight = useRef<Promise<Draft> | null>(null);
  const put = useCallback((next: Partial<typeof view>) => { live.current = { ...live.current, ...next }; setView(live.current); }, []);

  const take = useCallback((next: Draft, sent?: Local[]) => {
    const { basis, local } = live.current;
    if (sent) put({ basis: next, local: local.map((l) => { const i = sent.findIndex((s) => s.key === l.key); return i < 0 ? l : { ...l, id: next.blocks[i]?.id }; }) });
    else if (same(local, basis)) put({ basis: next, local: fromDraft(next, local) });
    else if (next.content_sha256 === basis.content_sha256) put({ basis: next });
  }, [put]);
  // Something else read the draft again: a claim, the list, another tab.
  useEffect(() => { if (d.version > live.current.basis.version || (d.version === live.current.basis.version && d !== live.current.basis)) take(d); }, [d, take]);

  const cache = useCallback((next: Draft) => {
    client.setQueryData(sq.draft(next.id).queryKey, next);
    void client.invalidateQueries({ queryKey: ['content', 'drafts'] });
    void client.invalidateQueries({ queryKey: ['content', 'calendar'] });
  }, [client]);
  /** Saves what is unsaved and answers the draft as the server has it. Throws when it was not saved. */
  const save = useCallback(async (): Promise<Draft> => {
    while (flight.current) await flight.current.catch(() => null);
    const { basis, local } = live.current;
    if (same(local, basis)) return basis;
    setSaving(true);
    flight.current = content.saveBlocks(basis.id, { version: basis.version, blocks: local.map(({ id, text, alt_text }): BlockInput => ({ ...(id ? { id } : {}), text, alt_text })) });
    try { const next = await flight.current; take(next, local); setError(null); cache(next); return next; }
    catch (e) { setError(e); throw e; }
    finally { flight.current = null; setSaving(false); }
  }, [take, cache]);
  /**
   * Any other change to the draft: a claim, a flag, its idea. The server raises the version for these too,
   * so they and the saves go one after the other, and each starts from the version the last one left.
   */
  const act = useCallback(async (run: (version: number) => Promise<Draft>): Promise<Draft> => {
    while (flight.current) await flight.current.catch(() => null);
    flight.current = run(live.current.basis.version).then((next) => { take(next); cache(next); return next; });
    try { return await flight.current; } finally { flight.current = null; }
  }, [take, cache]);
  const reload = async () => {
    const next = await client.fetchQuery({ ...sq.draft(d.id), staleTime: 0 });
    put({ basis: next, local: fromDraft(next) }); setError(null);
  };
  const dirty = !same(view.local, view.basis);
  // A save makes a version, so it waits for a real pause. Leaving the text saves at once.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- every change starts the pause again
  useEffect(() => { if (!dirty || error) return; const t = setTimeout(() => void save().catch(() => null), 10_000); return () => clearTimeout(t); }, [dirty, error, save, view.local]);
  useEffect(() => () => { if (!same(live.current.local, live.current.basis)) void save().catch(() => null); }, [save]);
  useEffect(() => { if (!dirty) return; const stop = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', stop); return () => window.removeEventListener('beforeunload', stop); }, [dirty]);

  return {
    draft: view.basis, blocks: view.local, dirty, saving, error, save, reload,
    set: (next: Local[] | ((old: Local[]) => Local[])) => put({ local: typeof next === 'function' ? next(live.current.local) : next }),
    act,
    current: () => live.current,
  };
}
export type Text = ReturnType<typeof useText>;
