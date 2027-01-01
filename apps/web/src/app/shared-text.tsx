import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { useState } from 'react';
import { q } from '@/api/endpoints';
import type { Approval, Artifact } from '@/api/types';
import { bytes } from '@/ui/format';
import { Button, InlineError, Loading } from '@/ui/kit';
import { Markdown } from '@/ui/markdown';
import './shared-text.css';

type Shared = { id: string; hash: string | undefined; about: UseQueryResult<Artifact>; text: UseQueryResult<string> };
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
export const isText = (mime: string) => /^text\/|^application\/(.+\+)?json\b/i.test(mime);
/** A byte that is no text is decoded to U+FFFD. What is on the page is then not what is sent. */
const readable = (text: string) => !/[\0\uFFFD]/.test(text);
/** Addresses of links and images, and reference lines, are not visible once Markdown is formatted. */
export const hides = (text: string) => /\]\s?[([]|^[ \t>]*\[[^\]]+\]:/m.test(text);

/** The artifacts of a request, read again each time the request is opened. */
export function useShared(approval: Approval): Shared[] {
  const ids = strings(approval.preview.artifact_ids);
  const hashes = strings(approval.preview.hashes);
  const about = useQueries({ queries: ids.map((id) => ({ ...q.artifact(id), staleTime: 0 })) });
  const text = useQueries({ queries: ids.map((id, i) => ({ ...q.artifactContent(id), staleTime: 0, enabled: isText(about[i]?.data?.mime ?? '') })) });
  return ids.map((id, i) => ({ id, hash: hashes[i], about: about[i]!, text: text[i]! }));
}
const changed = (s: Shared) => s.about.data !== undefined && s.about.data.sha256 !== s.hash;
const foreign = (s: Shared) => s.about.data !== undefined && (!isText(s.about.data.mime) || (s.text.data !== undefined && !readable(s.text.data)));
/** Why this cannot be approved yet, or null when every text is on the page. */
export function notRead(all: Shared[]): string | null {
  if (all.some(changed)) return 'The content changed. A new request is needed';
  if (all.some((s) => s.about.isError || s.text.isError)) return 'The text did not load, so you cannot read what is sent';
  if (all.some(foreign)) return 'Part of this cannot be shown as text';
  if (all.some((s) => !s.about.isFetchedAfterMount || !s.text.isFetchedAfterMount)) return 'The text is still loading';
  return null;
}

export function SharedTexts({ all, open }: { all: Shared[]; open: boolean }) {
  return <>{all.map((s) => <SharedText key={s.id} shared={s} open={open} />)}</>;
}
function SharedText({ shared: s, open }: { shared: Shared; open: boolean }) {
  const a = s.about.data;
  const failed = s.about.isError ? s.about : s.text.isError ? s.text : null;
  return (
    <section className="stack" aria-label={a?.title ?? 'Shared text'}>
      {a ? <div><h2 className="wrap-any">{a.title}</h2><p className="muted">{bytes(a.size)}{a.is_demo ? ', synthetic data' : ''}</p></div> : null}
      {changed(s) ? <p className="note bad-edge" role="alert">{open ? 'The content changed after this request was made. A new request is needed.' : 'The content changed after this request was made. This is not the text that was decided on.'}</p> : null}
      {failed ? <div className="stack"><p>This text did not load.</p><InlineError error={failed.error} /><div><Button small onClick={() => void failed.refetch()}>Try again</Button></div></div>
        : foreign(s) ? <p className="note warn-edge">This cannot be shown as text{a ? ` (${a.mime})` : ''}.</p>
        : a && s.text.data !== undefined ? <Text key={s.text.data} text={s.text.data} artifact={a} /> : <Loading lines={4} />}
    </section>
  );
}
function Text({ text, artifact: a }: { text: string; artifact: Artifact }) {
  const markdown = a.mime.includes('markdown');
  const hidden = markdown && hides(text);
  const [exact, setExact] = useState(hidden || !markdown);
  if (!text) return <p className="muted">This text is empty.</p>;
  return (
    <>
      {markdown ? <div className="row wrap spread"><p className="muted">{exact ? 'Exact text' : 'Formatted'}{hidden ? '. Formatting hides the addresses of links and images.' : ''}</p><Button small onClick={() => setExact(!exact)}>{exact ? 'Show formatted' : 'Show exact text'}</Button></div> : null}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="panel pad shared-text" role="region" tabIndex={0} aria-label={`Text of ${a.title}`}>{exact ? <pre>{text}</pre> : <Markdown>{text}</Markdown>}</div>
    </>
  );
}
