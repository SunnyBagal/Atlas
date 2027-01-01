import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { build, buildQ, type Hours, type Product, type ProductStatus, type WorkItem, type WorkKind, type WorkStatus } from '@/api/build';
import { ApiError } from '@/api/client';
import { useSubject } from '@/app/hooks';
import { useEdit } from '@/features/chief/shared';
import { Button, Field, IconButton, InlineError, Loaded, Overlay, SaveError, toast, toastError } from '@/ui/kit';
import { SharedWithFoundry } from '@/app/shared-work';
import { First } from './first';
import './build.css';

export const WORK: Record<WorkStatus, string> = { doing: 'Doing', review: 'In review', ready: 'Ready', backlog: 'Backlog', done: 'Done', cut: 'Cut' };
export const KINDS: Record<WorkKind, string> = { task: 'Task', risk: 'Risk', debt: 'Technical debt', blocker: 'Blocker' };
export const PRIORITY = { 1: 'Must have', 2: 'Should have', 3: 'Nice to have' } as const;
const PRODUCT: Record<ProductStatus, string> = { idea: 'Idea', active: 'Active', paused: 'Paused', shipped: 'Shipped', dropped: 'Dropped' };
export const isOpen = (w: WorkItem) => w.status !== 'done' && w.status !== 'cut';
export const hours = (h: Hours | null, none = 'no estimate') => (!h ? none : h.low_hours === h.high_hours ? `${h.low_hours} h` : `${h.low_hours} to ${h.high_hours} h`);
export const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
export const waitsFor = (w: WorkItem, all: WorkItem[]) => all.filter((o) => w.depends_on.includes(o.id) && isOpen(o));

/** A write that refreshes everything Foundry shows. Pass `quiet` when the form shows the error itself. */
export function useAct<I, O>(mutationFn: (input: I) => Promise<O>, options: { done?: string; after?: (out: O) => void; quiet?: boolean; gone?: string } = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (out) => {
      await Promise.all(['build', 'handoffs', 'approvals', 'notifications', 'home'].map((key) => client.invalidateQueries({ queryKey: [key], predicate: (query) => options.gone === undefined || !query.queryKey.includes(options.gone) })));
      if (options.done) toast(options.done);
      options.after?.(out);
    },
    onError: (error) => {
      // Somebody else was faster, so what this page shows is old. Forms keep what was typed.
      if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey: ['build'] });
      if (!options.quiet) toastError(error);
    },
  });
}
/** One text per line. The text stays as typed until it is saved. */
export function LinesInput({ value, onChange, rows = 3, ...rest }: { value: string[]; onChange: (next: string[]) => void; rows?: number; 'aria-label'?: string }) {
  const [text, setText] = useState(value.join('\n'));
  return <textarea className="input" rows={Math.max(rows, value.length + 1)} {...rest} value={text} onChange={(e) => { setText(e.target.value); onChange(lines(e.target.value)); }} />;
}
/** Empty is unknown. Anything that is not a number of hours is undefined. */
export const readHours = (text: string): number | null | undefined => { const t = text.trim().replace(',', '.'); if (!t) return null; const n = Number(t); return Number.isFinite(n) && n >= 0 && n <= 10_000 ? n : undefined; };
/** A low and a high estimate. Both or none. */
export function HoursInput({ value, onChange }: { value: Hours | null; onChange: (next: Hours | null | undefined) => void }) {
  const [text, setText] = useState({ low: value ? String(value.low_hours) : '', high: value ? String(value.high_hours) : '' });
  const read = (t: typeof text) => { const low = readHours(t.low); const high = readHours(t.high); return low === null && high === null ? null : typeof low === 'number' && typeof high === 'number' && low <= high ? { low_hours: low, high_hours: high } : undefined; };
  const set = (patch: Partial<typeof text>) => { const next = { ...text, ...patch }; setText(next); onChange(read(next)); };
  const bad = read(text) === undefined;
  return (
    <fieldset className="field"><legend>Estimate in hours</legend>
      <div className="row"><input className="input" inputMode="decimal" aria-label="Lowest hours" aria-invalid={bad} placeholder="unknown" value={text.low} onChange={(e) => set({ low: e.target.value })} /><span className="muted">to</span><input className="input" inputMode="decimal" aria-label="Highest hours" aria-invalid={bad} placeholder="unknown" value={text.high} onChange={(e) => set({ high: e.target.value })} /></div>
      <small>{bad ? 'Give both numbers, the lower one first' : 'Leave both empty if you do not know'}</small></fieldset>
  );
}

const LAST = 'atlas.foundry.product';
/** The product every Foundry screen is about. Only its id is remembered between visits. */
export function Frame({ owner, titled, children }: { /** The page itself shows the outcome. */ titled?: boolean; /** The product of the record in the address. It wins over the remembered one. */ owner?: string; children: (product: Product) => ReactNode }) {
  const [params, setParams] = useSearchParams();
  const products = useQuery(buildQ.products());
  const asked = owner ?? params.get('product') ?? localStorage.getItem(LAST);
  return <Loaded query={products} lines={9}>{({ items }) => {
    const current = items.find((p) => p.id === asked) ?? items.find((p) => p.status === 'active') ?? items[0];
    if (!current) return <><div className="shared-first"><SharedWithFoundry hint="Use its words for the answers below. It stays here until you are done with it." /></div><First done={(p) => { localStorage.setItem(LAST, p.id); setParams({ product: p.id }); }} /></>;
    return <Inside key={current.id} product={current} all={items} choose={(id) => { localStorage.setItem(LAST, id); setParams({ product: id }); }} locked={Boolean(owner)} titled={titled}>{children(current)}</Inside>;
  }}</Loaded>;
}
function Inside({ product: p, all, choose, locked, titled, children }: { titled?: boolean; product: Product; all: Product[]; choose: (id: string) => void; locked: boolean; children: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const form = params.get('form');
  const open = (value: string | null) => setParams((old) => { const next = new URLSearchParams(old); if (value) next.set('form', value); else next.delete('form'); return next; }, { replace: !value });
  useEffect(() => { localStorage.setItem(LAST, p.id); }, [p.id]);
  useSubject('product', p.id, `the product ${p.name}`);
  return (
    <div className="fd">
      <header className="fd-head">
        {locked || all.length === 1 ? <strong className="clip">{p.name}</strong> : <select className="input fd-switch" aria-label="Product" value={p.id} onChange={(e) => choose(e.target.value)}>{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
        <p className="grow clip muted">{PRODUCT[p.status]}{p.is_demo ? ', synthetic data' : ''}{titled ? '' : `. ${p.outcome ?? 'No outcome yet'}`}</p>
        <IconButton label="Edit product" small onClick={() => open('product')}><Pencil /></IconButton><Button small onClick={() => open('new')}><Plus />Product</Button>
      </header>
      <div className="fd-body" data-scroll>{children}</div>
      <Overlay open={form === 'new' || form === 'product'} onClose={() => open(null)} title={form === 'new' ? 'New product' : 'Edit product'}>
        {form === 'new' ? <ProductForm done={(made) => { localStorage.setItem(LAST, made.id); setParams({ product: made.id }); }} /> : <ProductEdit product={p} close={() => open(null)} />}
      </Overlay>
    </div>
  );
}
function ProductForm({ done }: { done: (p: Product) => void }) {
  const [form, setForm] = useState({ name: '', outcome: '' });
  const act = useAct(build.createProduct, { quiet: true, after: done });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (form.name.trim() && !act.isPending) act.mutate({ name: form.name.trim(), outcome: form.outcome.trim() || null }); }}>
      <Field label="Name"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
      <Field label="One outcome" hint="What somebody can do that they cannot do today. You can add it later."><textarea className="input" rows={2} value={form.outcome} onChange={(e) => setForm({ ...form, outcome: e.target.value })} /></Field>
      <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={!form.name.trim() && 'Enter a name'}>Add product</Button></div>
    </form>
  );
}
function ProductEdit({ product, close }: { product: Product; close: () => void }) {
  const edit = useEdit(product);
  const act = useAct(() => build.saveProduct(product.id, { version: edit.base.version, ...edit.changes }), { quiet: true, done: 'Product saved', after: close });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (edit.form.name.trim() && !act.isPending) act.mutate(undefined); }}>
      <Field label="Name"><input className="input" value={edit.form.name} onChange={(e) => edit.change({ name: e.target.value })} /></Field>
      <Field label="One outcome"><textarea className="input" rows={2} value={edit.form.outcome ?? ''} onChange={(e) => edit.change({ outcome: e.target.value || null })} /></Field>
      <Field label="Status" hint="This only changes the label. To ship, use Releases."><select className="input" value={edit.form.status} onChange={(e) => edit.change({ status: e.target.value as ProductStatus })}>{Object.entries(PRODUCT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <SaveError error={act.error} reload={() => { edit.reset(); act.reset(); }} /><div><Button type="submit" variant="primary" why={!edit.form.name.trim() && 'Enter a name'}>Save product</Button></div>
    </form>
  );
}
/** A list and one open record. */
export function useOpen(key: string): (patch: string | null) => void {
  const [, setParams] = useSearchParams();
  return (value) => setParams((old) => { const next = new URLSearchParams(old); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: !value });
}
