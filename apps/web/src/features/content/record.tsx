import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { content, type Draft, type Platform, type Publication, sq } from '@/api/content';
import { Button, Field, InlineError, Overlay, toast } from '@/ui/kit';
import { day, PLATFORMS, safeUrl, today } from './shared';

const guess = (url: string): Platform | null => { try { const host = new URL(url).hostname.replace(/^www\./, ''); return host === 'x.com' || host === 'twitter.com' ? 'x' : host.endsWith('linkedin.com') ? 'linkedin' : 'other'; } catch { return null; } };
/** The owner's own record. Nothing is opened or checked at the address. */
export function RecordPost({ draft, onClose }: { draft: Draft | null; onClose: () => void }) {
  const client = useQueryClient();
  const [url, setUrl] = useState('');
  const [chosen, setChosen] = useState<Platform | null>(null);
  const [on, setOn] = useState(today());
  const [changed, setChanged] = useState(false);
  const platform = chosen ?? guess(url) ?? (draft?.format === 'linkedin' ? 'linkedin' : 'x');
  const why = safeUrl(url) && guess(url) ? (on ? null : 'Choose the date') : 'Paste the address of the post';
  const save = useMutation({
    mutationFn: () => content.publish({ draft_id: draft?.id ?? null, platform, url: url.trim(), published_on: on, text_changed: changed }),
    onSuccess: (p) => {
      void client.invalidateQueries({ queryKey: ['content'] });
      // The same post is recorded once. An older record answers with its own draft and date.
      toast(p.draft_id !== (draft?.id ?? null) || p.published_on !== on ? `This post was already recorded, on ${day(p.published_on)}.` : 'Recorded'); onClose();
    },
  });
  return (
    <Overlay title={draft ? 'Record that you posted it' : 'Record a post'} open onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why && !save.isPending) save.mutate(); }}>
      <p>Atlas did not post anything and does not open the address. This is your own record, so that you can add numbers later.</p>
      <Field label="Address of the post"><input className="input" type="url" required placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value.trim())} /></Field>
      <div className="sg-two"><Field label="Where"><select className="input" value={platform} onChange={(e) => setChosen(e.target.value as Platform)}>{Object.entries(PLATFORMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Date you posted it"><input className="input" type="date" required max={today()} value={on} onChange={(e) => setOn(e.target.value)} /></Field></div>
      {draft ? <label className="check"><input type="checkbox" checked={changed} onChange={(e) => setChanged(e.target.checked)} />I changed the text when I posted it</label> : null}
      <InlineError error={save.error} /><div className="row"><Button type="submit" variant="primary" why={why ?? (save.isPending && 'Saving')}>Record it</Button><Button variant="plain" onClick={onClose}>Cancel</Button></div>
    </form></Overlay>
  );
}

/** "on X" is a place the owner knows; for other sites the post itself is meant. */
export const notThePost = (platform: Platform) => `This does not delete the post${platform === 'other' ? ' itself' : ` on ${PLATFORMS[platform]}`}.`;
const AFTER: Partial<Record<Draft['status'], string>> = {
  ready: 'Its draft is ready to copy again.', editing: 'Its draft is open again and must be checked before you copy it.', published: 'Its draft stays as posted, because another record uses it.',
};
/** Deletes a wrong record, then says what became of the draft. */
export function ForgetPost({ post: p, onClose }: { post: Publication; onClose: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: async () => {
      await content.forgetPost(p.id);
      // The record is gone by now, so a draft that cannot be read is no reason to report a failure.
      const draft = p.draft_id ? await client.fetchQuery({ ...sq.draft(p.draft_id), staleTime: 0 }).catch(() => null) : null;
      // The list first: the dialog then gives the focus to the page, not to a row that is about to go.
      await client.invalidateQueries({ queryKey: ['content', 'publications'] });
      void client.invalidateQueries({ queryKey: ['content'] });
      return draft;
    },
  });
  const draft = remove.data;
  return (
    <Overlay title={remove.isSuccess ? 'Record deleted' : 'Delete this record?'} open onClose={onClose}>
      {remove.isSuccess ? <div className="stack"><p role="status">{p.title}. {draft ? AFTER[draft.status] : ''}</p><div className="row">{draft ? <Button variant="primary" onClick={() => void navigate(`/signal/studio/${draft.id}`)}>Open the draft</Button> : null}<Button onClick={onClose}>Close</Button></div></div>
        : <div className="stack"><p><strong>{p.title}</strong>, posted {day(p.published_on)}<br /><span className="muted wrap-any">{p.url}</span></p><p>{notThePost(p.platform)} It removes your record here, with all its numbers.</p>
          {p.draft_id ? <p className="muted">The draft stays. It is ready again if its text is still the one you checked.</p> : null}<InlineError error={remove.error} />
          <div className="row"><Button variant="danger" why={remove.isPending && 'Deleting'} onClick={() => remove.mutate()}>Delete record</Button><Button onClick={onClose}>Keep it</Button></div></div>}
    </Overlay>
  );
}
