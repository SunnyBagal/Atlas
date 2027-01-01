import type { UseQueryResult } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { Dialog, Tooltip } from 'radix-ui';
import { type ButtonHTMLAttributes, type ReactElement, type ReactNode, type Ref, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useInRouterContext, useLocation } from 'react-router';
import { ApiError } from '@/api/client';
import { AgentMark, isAgent } from './marks';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'plain' | 'danger'; small?: boolean; icon?: boolean; ref?: Ref<HTMLButtonElement>;
  /** Why the action is unavailable right now. The button stays focusable and says so. */
  why?: string | null | false;
};
export function Button({ tip, variant = 'default', small, icon, why, className = '', onClick, children, ...rest }: ButtonProps & { tip?: string }) {
  const button = (
    <button type="button" {...rest} className={`btn ${variant} ${small ? 'sm' : ''} ${icon ? 'icon' : ''} ${className}`} aria-disabled={why ? true : rest['aria-disabled']}
      onClick={(event) => { if (why) event.preventDefault(); else onClick?.(event); }}>
      {children}
    </button>
  );
  // Always the same tree: a button that becomes available must keep its element, and so its focus.
  return <Tip text={why || tip}>{button}</Tip>;
}
export function IconButton({ label, children, ...rest }: Omit<ButtonProps, 'icon'> & { label: string }) {
  return <Button variant="plain" icon aria-label={label} tip={label} {...rest}>{children}</Button>;
}
export function Tip({ text, children, side }: { text: ReactNode; children: ReactElement; side?: 'right' | 'bottom' }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip.Root open={Boolean(text) && open} onOpenChange={setOpen}>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal><Tooltip.Content className="tooltip" sideOffset={6} side={side} collisionPadding={8}>{text}</Tooltip.Content></Tooltip.Portal>
    </Tooltip.Root>
  );
}

type OverlayProps = { open: boolean; onClose: () => void; title: ReactNode; kind?: 'center' | 'center wide' | 'sheet' | 'full' | 'left'; actions?: ReactNode; children: ReactNode; bare?: boolean; /** Long text without controls: lets the keyboard scroll it. */ scrolls?: boolean; onKeyDown?: (e: React.KeyboardEvent) => void };
/** Every modal surface. Remembers what had focus and gives it back, also when opened by URL or shortcut. */
export function Overlay({ open, onClose, title, kind = 'center', actions, children, bare, scrolls, onKeyDown }: OverlayProps) {
  const before = useRef<Element | null>(null);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className={`overlay ${kind}`} aria-describedby={undefined} onKeyDown={onKeyDown}
          onOpenAutoFocus={(event) => {
            before.current = document.activeElement;
            // Forms start in their first field. Everything else starts on the surface itself, so no
            // button opens its tooltip and takes the first Escape.
            event.preventDefault();
            const surface = event.currentTarget as HTMLElement;
            (kind.startsWith('center') ? (surface.querySelector<HTMLElement>('input:not([type="file"]), textarea') ?? surface) : surface).focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // The page may have placed the focus already, for example on a card that moved.
            const now = document.activeElement;
            if (now && now !== document.body && !(event.currentTarget as HTMLElement | null)?.contains(now)) return;
            const target = before.current;
            (target instanceof HTMLElement && target.isConnected && target !== document.body ? target : document.getElementById('main'))?.focus();
          }}>
          {bare ? <Dialog.Title className="sr">{title}</Dialog.Title> : (
            <div className="overlay-head">
              <Dialog.Title asChild><h2 className="clip">{title}</h2></Dialog.Title>
              {actions}
              <Dialog.Close asChild><Button variant="plain" icon aria-label="Close"><X /></Button></Dialog.Close>
            </div>
          )}
          {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
          {bare ? children : <div className="overlay-body" tabIndex={scrolls ? 0 : undefined}>{children}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Loading({ lines = 4, label = 'Loading' }: { lines?: number; label?: string }) {
  return <div className="skeleton" role="status" aria-label={label}>{Array.from({ length: lines }, (_, i) => <i key={i} style={{ width: `${88 - ((i * 23) % 47)}%` }} />)}</div>;
}
/** The sign of the agent whose page this is. */
export function PageMark() {
  const slug = useLocation().pathname.split('/')[1] ?? '';
  return isAgent(slug) ? <AgentMark agent={slug} size={40} /> : null;
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="state">{useInRouterContext() ? <PageMark /> : null}<h2>{title}</h2>{children ? <p>{children}</p> : null}{action}</div>;
}
export const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something unexpected happened.');
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const offline = error instanceof ApiError && error.offline;
  const missing = error instanceof ApiError && error.status === 404;
  return (
    <div className="state" role="alert">
      <h1 className="state-title">{offline ? 'The ATLAS API is not answering' : missing ? 'Not found' : 'This did not load'}</h1>
      <p>{offline ? <>Start it with <code>scripts/dev.sh</code>, then try again.</> : errorText(error)}</p>
      {retry && !missing ? <Button onClick={retry}>Try again</Button> : null}
    </div>
  );
}
/** Loading, error, stale-while-offline and data, in one place. */
export function Loaded<D>({ query, children, lines }: { query: UseQueryResult<D>; children: (data: D) => ReactNode; lines?: number }) {
  if (query.data !== undefined) {
    return <>{query.error ? <p className="note warn-edge" role="status">Showing the last copy. The refresh failed: {errorText(query.error)}</p> : null}{children(query.data)}</>;
  }
  if (query.error) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  return <Loading lines={lines} />;
}
export function InlineError({ error }: { error: unknown }) {
  return error ? <p className="note bad-edge" role="alert">{errorText(error)}</p> : null;
}
/** For a form with a version. After a conflict, what was typed stays until the owner decides. */
export function SaveError({ error, reload }: { error: unknown; reload: () => void }) {
  return error instanceof ApiError && error.status === 409 && error.code === 'version_conflict' ? <Changed reload={reload} /> : <InlineError error={error} />;
}
export function Changed({ locked, reload }: { locked?: boolean; reload: () => void }) {
  return <div className="note warn-edge row wrap spread" role="alert"><span className="grow">This was {locked ? 'locked' : 'changed'} somewhere else, so your changes were not saved. They are still here.</span><Button small onClick={reload}>Load the saved version</Button></div>;
}
export function Partial({ more }: { more: string | null | undefined }) {
  return more ? <p className="muted" style={{ padding: '8px 12px' }}>Only the first page is shown.</p> : null;
}
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  // The control is always the child, so the wrapping label names it.
  // oxlint-disable-next-line jsx-a11y/label-has-associated-control
  return <label className="field"><span>{label}</span>{children}{hint ? <small>{hint}</small> : null}</label>;
}

type Toast = { id: number; text: string; tone: 'info' | 'bad' };
let toasts: Toast[] = [];
let nextToast = 0;
const listeners = new Set<() => void>();
const publish = (next: Toast[]) => { toasts = next; for (const fn of listeners) fn(); };
export function toast(text: string, tone: Toast['tone'] = 'info') {
  const id = ++nextToast;
  publish([...toasts.slice(-2), { id, text, tone }]);
  setTimeout(() => publish(toasts.filter((t) => t.id !== id)), tone === 'bad' ? 9000 : 4500);
}
export const toastError = (error: unknown) => toast(errorText(error), 'bad');
type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
/** How far up the messages go so that they lie on no control. Without such a place nearby they stay in the corner. */
export function freeLift(box: Box, controls: Box[], most = 240): number {
  for (let up = 0; up <= most; up += 8) if (!controls.some((c) => c.left < box.right && c.right > box.left && c.top < box.bottom - up && c.bottom > box.top - up)) return up;
  return 0;
}
/** Measured again while a message is shown, because the page under it changes after a save. */
function useLift(shown: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [lift, setLift] = useState(0);
  useLayoutEffect(() => {
    if (!shown) return;
    const measure = () => {
      const own = ref.current;
      if (!own) return;
      const at = own.getBoundingClientRect();
      const now = Number.parseFloat(own.style.translate.split(' ')[1] ?? '') || 0;
      const root = [...document.querySelectorAll('[role=dialog]')].at(-1) ?? document;
      const controls = [...root.querySelectorAll('button, a[href], input, select, textarea')].filter((e) => !own.contains(e)).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
      setLift(freeLift({ left: at.left, right: at.right, top: at.top - now, bottom: at.bottom - now }, controls));
    };
    measure();
    const timer = setInterval(measure, 200);
    return () => clearInterval(timer);
  }, [shown]);
  return { ref, style: { translate: `0 ${-lift}px` } };
}
export function Toaster() {
  const items = useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => toasts);
  const place = useLift(items.length > 0);
  return (
    <div {...place} className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className="toast"><span className={`grow ${t.tone === 'bad' ? 'bad' : ''}`}>{t.text}</span>
          <button type="button" aria-label="Dismiss" onClick={() => publish(toasts.filter((x) => x.id !== t.id))}><X size={15} /></button></div>
      ))}
    </div>
  );
}
