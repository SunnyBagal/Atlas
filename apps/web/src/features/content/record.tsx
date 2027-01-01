import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { content, type Draft, type Platform } from '@/api/content';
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
