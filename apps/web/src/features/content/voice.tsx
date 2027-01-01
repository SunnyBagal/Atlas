import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { content, sq, type Voice } from '@/api/content';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, IconButton, InlineError, Loaded, toast, toastError } from '@/ui/kit';
import { lines, SaveError } from './shared';

const LISTS: [keyof Voice & ('topics' | 'tone' | 'avoid' | 'claim_boundaries' | 'prefer_words' | 'never_words'), string, string][] = [
  ['topics', 'Topics', 'What you write about.'], ['tone', 'Tone', 'How it should sound.'], ['avoid', 'Leave out', 'Things you do not want to write.'], ['claim_boundaries', 'Do not talk about', 'Subjects that stay out of public text.'],
  ['prefer_words', 'Words you like', ''], ['never_words', 'Words you never use', 'A draft with one of these gets a note.'],
];
const MISSING: Record<string, string> = { audience: 'who you write for', topics: 'your topics', samples: 'one approved sample', tone: 'your tone' };
export default function VoicePage() {
  const voice = useQuery(sq.voice());
  const samples = useQuery(sq.samples());
  const v = voice.data;
  if (v && samples.data && !samples.data.items.length && !v.audience && !LISTS.some(([k]) => v[k].length)) {
    return (
      <>
        <FirstVisit title="Who are you writing for?" action={<Begin key={v.version} voice={v} />} label="Example of the difference"
          steps={[{ title: 'Add one text of yours', text: 'Below on this page. A draft learns its rhythm from it.' }, { title: 'Say what to leave out', text: 'Words you never use, and subjects that stay private.' }, { title: 'Write from an idea', text: 'The next draft uses all of it.', to: '/signal/ideas' }]}
          example={<div className="stack loose"><div><p className="muted">Without a voice</p><p>Excited to share some key learnings about testing!</p></div><div className="sg-ex-post"><p className="muted">For engineers who have to defend the numbers, plain</p><p className="sg-ex-text">A test that cannot fail is not a test.</p></div></div>}>
          Two answers are enough to start. A draft then speaks to these people about these things, and not to everyone.
        </FirstVisit>
        <div className="page sg-voice"><Library /><details><summary>All other settings: tone, words, limits, posts a week</summary><div className="sg-all"><VoiceForm key={v.version} voice={v} /></div></details></div>
      </>
    );
  }
  return (
    <div className="page sg-voice">
      <header className="page-head"><div><h1>Voice</h1><p>These settings decide how a draft sounds. Where a sample disagrees with them, the settings win.</p></div></header>
      <Loaded query={voice} lines={8}>{(v) => <div className="sg-halves"><VoiceForm key={v.version} voice={v} /><Library /></div>}</Loaded>
    </div>
  );
}
/** The first two answers. They save into the same voice as the full form. */
function Begin({ voice: v }: { voice: Voice }) {
  const client = useQueryClient();
  const [audience, setAudience] = useState('');
  const [topics, setTopics] = useState('');
  const about = topics.split(',').map((x) => x.trim()).filter(Boolean);
  const save = useMutation({ mutationFn: () => content.saveVoice({ ...v, audience: audience.trim(), topics: about }), onSuccess: (next) => { client.setQueryData(sq.voice().queryKey, next); void client.invalidateQueries({ queryKey: ['content'] }); toast('Voice saved'); } });
  const why = audience.trim() || about.length ? save.isPending && 'Saving' : 'Answer at least one';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(); }}>
      <Field label="Your readers"><input className="input big" placeholder="One kind of reader is enough" value={audience} onChange={(e) => setAudience(e.target.value)} /></Field>
      <Field label="Your topics"><input className="input" placeholder="Separate them with commas" value={topics} onChange={(e) => setTopics(e.target.value)} /></Field>
      <SaveError error={save.error} reload={() => void client.invalidateQueries({ queryKey: ['content', 'voice'] })} />
      <div><Button type="submit" variant="primary" className="lg" why={why}>Save my voice</Button></div>
    </form>
  );
}
const toForm = (v: Voice) => ({ audience: v.audience, posts: v.posts_per_week === null ? '' : String(v.posts_per_week), limit: String(v.x_limit), ...Object.fromEntries(LISTS.map(([k]) => [k, v[k].join('\n')])) }) as Record<string, string>;
function VoiceForm({ voice: v }: { voice: Voice }) {
  const client = useQueryClient();
  // The saved values are read once, so that a refresh cannot replace what is being typed.
  const [f, setF] = useState(() => toForm(v));
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => content.saveVoice({ ...v, audience: f.audience!.trim(), posts_per_week: f.posts ? Number(f.posts) : null, x_limit: Number(f.limit), ...Object.fromEntries(LISTS.map(([k]) => [k, lines(f[k]!)])) }),
    onSuccess: (next) => { client.setQueryData(sq.voice().queryKey, next); void client.invalidateQueries({ queryKey: ['content'] }); toast('Voice saved'); },
  });
  const was = toForm(v);
  const changed = Object.keys(f).some((k) => f[k] !== was[k]);
  const submit = (e: FormEvent) => { e.preventDefault(); if (changed && !save.isPending) save.mutate(); };
  return (
    <form className="stack loose" onSubmit={submit}>
      {v.completeness.missing.length ? <p className="sg-missing"><strong>To sound like you, a draft still needs:</strong> {v.completeness.missing.map((m) => MISSING[m] ?? m.replaceAll('_', ' ')).join(', ')}.</p> : null}
      <Field label="Who you write for"><textarea className="input" rows={2} placeholder="One kind of reader is enough" value={f.audience} onChange={set('audience')} /></Field>
      <div className="sg-two">{LISTS.map(([k, label, hint]) => <Field key={k} label={label} hint={`${hint} One per line.`.trim()}><textarea className="input" rows={3} value={f[k]} onChange={set(k)} /></Field>)}</div>
      <div className="sg-two"><Field label="Posts a week" hint="The calendar tells you when a plan has more. Empty means no limit."><input className="input" type="number" min={0} max={50} value={f.posts} onChange={set('posts')} /></Field><Field label="Length limit for a post" hint="280 on a standard X account."><input className="input" type="number" required min={1} max={25000} value={f.limit} onChange={set('limit')} /></Field></div>
      <SaveError error={save.error} reload={() => void client.invalidateQueries({ queryKey: ['content', 'voice'] })} />
      <div><Button type="submit" variant="primary" why={changed ? save.isPending && 'Saving' : 'Nothing changed'}>Save voice</Button></div>
    </form>
  );
}
function Library() {
  const client = useQueryClient();
  const samples = useQuery(sq.samples());
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [approved, setApproved] = useState(false);
  const refresh = () => { void client.invalidateQueries({ queryKey: ['content', 'samples'] }); void client.invalidateQueries({ queryKey: ['content', 'voice'] }); };
  const add = useMutation({ mutationFn: () => content.addSample({ title: title.trim(), text: text.trim(), approved }), onSuccess: () => { setTitle(''); setText(''); setApproved(false); refresh(); } });
  const approve = useMutation({ mutationFn: ({ id, on }: { id: string; on: boolean }) => content.approveSample(id, on), onSuccess: refresh, onError: toastError });
  const remove = useMutation({ mutationFn: (id: string) => content.deleteSample(id), onSuccess: () => { refresh(); toast('Sample deleted'); }, onError: toastError });
  const why = !title.trim() ? 'Give it a name' : !text.trim() ? 'Paste the text' : add.isPending && 'Saving';
  return (
    <section className="stack"><h2>Samples of your writing</h2><p className="muted">Only samples you approve can be sent to a model. Use your own texts, not those of others.</p>
      <Loaded query={samples} lines={3}>{({ items, conflicts }) => <>{conflicts.map((c) => <p key={c.text} className="note warn-edge">{c.text}</p>)}
        {items.length ? <ul className="list sg-samples">{items.map((s) => <li key={s.id}><div className="row wrap spread"><strong className="grow">{s.title}{s.is_demo ? <span className="muted">, synthetic</span> : null}</strong><label className="check"><input type="checkbox" checked={s.approved} disabled={approve.isPending} onChange={(e) => approve.mutate({ id: s.id, on: e.target.checked })} />A model may read it</label><IconButton small label={`Delete ${s.title}`} why={remove.isPending && 'Deleting'} onClick={() => remove.mutate(s.id)}><Trash2 /></IconButton></div><p className="sg-note">{s.text}</p></li>)}</ul> : <p className="muted">No samples yet.</p>}</>}</Loaded>
      <form className="stack panel pad" onSubmit={(e) => { e.preventDefault(); if (!why) add.mutate(); }}><h3>Add a sample</h3><Field label="Name"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field><Field label="Text"><textarea className="input" rows={5} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <label className="check"><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />A model may read it</label><InlineError error={add.error} /><div><Button type="submit" why={why}>Add sample</Button></div></form></section>
  );
}
