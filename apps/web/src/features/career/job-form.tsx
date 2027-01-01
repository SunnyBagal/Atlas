import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '@/api/client';
import { career, type CareerSkill, cq, type Job, type JobInput, type Parsed, type WorkMode } from '@/api/career';
import { plural } from '@/ui/format';
import { Button, Field, IconButton, InlineError, Overlay, toast } from '@/ui/kit';
import { MODES, SaveError } from './shared';

const LEVELS = ['junior', 'mid', 'senior', 'staff'];
/** Text that can be cleared: an empty field means unknown, not an empty value. */
function JobFields({ job, change, skills }: { job: JobInput; change: (patch: Partial<JobInput>) => void; skills: CareerSkill[] }) {
  const text = (key: 'location' | 'source_url' | 'compensation' | 'eligibility_note', label: string, hint?: string) => <Field label={label} hint={hint}><input className="input" value={job[key] ?? ''} placeholder="unknown" onChange={(e) => change({ [key]: e.target.value || null })} /></Field>;
  const need = (i: number, patch: Partial<JobInput['requirements'][number]>) => change({ requirements: job.requirements.map((r, n) => (n === i ? { ...r, ...patch } : r)) });
  return (
    <div className="stack">
      <div className="vc-form two"><Field label="Title"><input className="input" required value={job.title} onChange={(e) => change({ title: e.target.value })} /></Field><Field label="Employer"><input className="input" required value={job.employer} onChange={(e) => change({ employer: e.target.value })} /></Field></div>
      <div className="vc-form">{text('location', 'Location')}
        <Field label="Work mode"><select className="input" value={job.work_mode ?? ''} onChange={(e) => change({ work_mode: (e.target.value || null) as WorkMode | null })}><option value="">unknown</option>{Object.entries(MODES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Level"><select className="input" value={job.seniority ?? ''} onChange={(e) => change({ seniority: e.target.value || null })}><option value="">unknown</option>{[...new Set([...LEVELS, ...(job.seniority ? [job.seniority] : [])])].map((l) => <option key={l}>{l}</option>)}</select></Field></div>
      <div className="vc-form"><Field label="Closes on"><input className="input" type="date" value={job.closes_on ?? ''} onChange={(e) => change({ closes_on: e.target.value || null })} /></Field>{text('eligibility_note', 'Work eligibility')}{text('compensation', 'Pay')}</div>
      {text('source_url', 'Link to the listing', 'Kept as a reference. Atlas does not open it.')}
      <fieldset className="stack"><legend><strong>Requirements</strong></legend>
        {job.requirements.map((r, i) => (
          <div key={r.id ?? i} className="vc-need"><input className="input" aria-label={`Requirement ${i + 1}`} value={r.text} onChange={(e) => need(i, { text: e.target.value })} />
            <select className="input" aria-label={`Requirement ${i + 1}: need`} value={r.kind} onChange={(e) => need(i, { kind: e.target.value as 'required' })}><option value="required">Required</option><option value="preferred">Preferred</option></select>
            <select className="input" aria-label={`Requirement ${i + 1}: your skill`} value={r.skill_id ?? ''} onChange={(e) => need(i, { skill_id: e.target.value || null })}><option value="">No skill linked</option>{skills.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            <IconButton label={`Remove requirement ${i + 1}`} onClick={() => change({ requirements: job.requirements.filter((_, n) => n !== i) })}><X /></IconButton></div>))}
        <div><Button small onClick={() => change({ requirements: [...job.requirements, { text: '', kind: 'required', skill_id: null, years: null }] })}><Plus />Add a requirement</Button></div></fieldset>
    </div>
  );
}
const complete = (j: JobInput) => (j.title.trim() && j.employer.trim() ? null : 'Fill in the title and the employer');
const tidy = (j: JobInput): JobInput => ({ ...j, requirements: j.requirements.filter((r) => r.text.trim()) });
const inputOf = (j: Job): JobInput => ({ title: j.title, employer: j.employer, location: j.location, work_mode: j.work_mode, seniority: j.seniority, source_url: j.source_url, source_name: j.source_name, external_id: j.external_id, posted_on: j.posted_on, closes_on: j.closes_on, compensation: j.compensation, description: j.description, requirements: j.requirements, eligibility_note: j.eligibility_note });

export function EditJob({ job, open, onClose }: { job: Job; open: boolean; onClose: () => void }) {
  return <Overlay kind="center wide" title="Edit job" open={open} onClose={onClose}>{open ? <EditForm key={job.version} job={job} onClose={onClose} /> : null}</Overlay>;
}
function EditForm({ job, onClose }: { job: Job; onClose: () => void }) {
  const client = useQueryClient();
  const skills = useQuery(cq.skills());
  const [form, setForm] = useState(() => inputOf(job));
  const refresh = () => client.invalidateQueries({ queryKey: ['career'] });
  const save = useMutation({ mutationFn: () => career.saveJob(job.id, { ...tidy(form), version: job.version }), onSuccess: async () => { await refresh(); toast('Job saved'); onClose(); } });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!complete(form) && !save.isPending) save.mutate(); }}>
      <JobFields job={form} change={(patch) => setForm({ ...form, ...patch })} skills={skills.data?.items ?? []} />
      <InlineError error={skills.error} /><SaveError error={save.error} reload={() => { save.reset(); void refresh(); }} />
      <div className="row"><Button type="submit" variant="primary" why={complete(form) ?? (save.isPending && 'Saving')}>Save job</Button><Button variant="plain" onClick={onClose}>Cancel</Button></div>
    </form>
  );
}

const EMPTY: JobInput = { title: '', employer: '', location: null, work_mode: null, seniority: null, source_url: null, source_name: 'Typed in', external_id: null, posted_on: null, closes_on: null, compensation: null, description: '', requirements: [], eligibility_note: null };
export function AddJobs({ open, onClose, read }: { open: boolean; onClose: () => void; /** A listing that was already read on the page. */ read?: Parsed | null }) {
  return <Overlay kind="center wide" title={read ? 'Check what was read' : 'Add jobs'} open={open} onClose={onClose}>{open ? read ? <Proposals found={read} back={onClose} onClose={onClose} /> : <Add onClose={onClose} /> : null}</Overlay>;
}
/** The first listing, pasted straight into the page. */
export function PasteListing({ onRead }: { onRead: (found: Parsed) => void }) {
  const [text, setText] = useState('');
  const read = useMutation({ mutationFn: () => career.parse({ text }), onSuccess: onRead });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !read.isPending) read.mutate(); }}>
      <Field label="Listing text"><textarea className="input big" rows={6} placeholder="Paste the whole listing here" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <InlineError error={read.error} />
      <div className="row wrap"><Button type="submit" variant="primary" className="lg" why={text.trim() ? read.isPending && 'Reading' : 'Paste a listing first'}>Read it</Button><Button variant="plain" onClick={() => onRead({ jobs: [EMPTY], warnings: [], duplicates: [] })}>Type it in instead</Button></div>
      <p className="muted">It is read on this computer. Nothing is saved until you have checked it.</p>
    </form>
  );
}
function Add({ onClose }: { onClose: () => void }) {
  const [from, setFrom] = useState<'text' | 'csv'>('text');
  const [text, setText] = useState('');
  const [found, setFound] = useState<Parsed | null>(null);
  const read = useMutation({ mutationFn: () => career.parse(from === 'text' ? { text } : { csv: text }), onSuccess: setFound });
  if (found) return <Proposals found={found} back={() => { setFound(null); read.reset(); }} onClose={onClose} />;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !read.isPending) read.mutate(); }}>
      <fieldset className="row wrap"><legend className="sr">What you have</legend>{([['text', 'One listing, as text'], ['csv', 'Several jobs, as CSV']] as const).map(([v, l]) => <label key={v} className="check"><input type="radio" name="from" checked={from === v} onChange={() => setFrom(v)} />{l}</label>)}</fieldset>
      <Field label={from === 'text' ? 'Listing text' : 'CSV rows'} hint={from === 'text' ? 'Lines such as "Title: …" and "Location: …" are recognised. Lines that start with a dash become requirements.' : 'The first row names the columns. title and employer are needed; location, work_mode and source_url are read too.'}>
        <textarea className={`input ${from === 'csv' ? 'mono' : ''}`} rows={12} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      {from === 'csv' ? <input type="file" accept=".csv,text/csv" aria-label="Choose a CSV file" onChange={(e) => { const file = e.target.files?.[0]; if (file) void file.text().then(setText); }} /> : null}
      <InlineError error={read.error} />
      <div className="row wrap"><Button type="submit" variant="primary" why={text.trim() ? read.isPending && 'Reading' : 'Paste something first'}>Read it</Button><Button onClick={() => setFound({ jobs: [EMPTY], warnings: [], duplicates: [] })}>Type it in instead</Button></div>
      <p className="muted">Nothing is saved until you have checked the result.</p>
    </form>
  );
}
type Row = { job: JobInput; keep: boolean; allow: boolean; error: unknown; saved: boolean };
/** What was read, before anything is saved. Each job is saved on its own, so one refusal does not lose the others. */
function Proposals({ found, back, onClose }: { found: Parsed; back: () => void; onClose: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const skills = useQuery(cq.skills());
  const [rows, setRows] = useState<Row[]>(() => found.jobs.map((job, i) => ({ job: { ...job, title: job.title ?? '', employer: job.employer ?? '' }, keep: !found.duplicates.some((d) => d.index === i), allow: false, error: null, saved: false })));
  const change = (i: number, patch: Partial<Row>) => setRows((old) => old.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => r.keep && !r.saved);
  const unfinished = chosen.map((r) => complete(r.job)).find(Boolean);
  const save = useMutation({
    mutationFn: async () => {
      const saved: Job[] = []; let failed = 0;
      for (const [i, row] of rows.entries()) {
        if (!row.keep || row.saved) continue;
        try { saved.push(await career.createJob({ ...tidy(row.job), allow_similar: row.allow || undefined })); change(i, { saved: true, error: null }); } catch (error) { failed++; change(i, { error }); }
      }
      return { saved, failed };
    },
    onSuccess: async ({ saved, failed }) => {
      if (saved.length) { await client.invalidateQueries({ queryKey: ['career'] }); toast(`Saved ${plural(saved.length, 'job')}`); }
      if (!failed) void navigate(`/vector/opportunities/${saved[0]!.id}`);
    },
  });
  const goTo = (id: string) => { onClose(); void navigate(`/vector/opportunities/${id}`); };
  return (
    <form className="stack loose" onSubmit={(e) => { e.preventDefault(); if (chosen.length && !unfinished && !save.isPending) save.mutate(); }}>
      {found.warnings.length ? <div className="note warn-edge"><p>Some things were not found, so they stay unknown:</p><ul className="vc-reasons">{found.warnings.map((w) => <li key={w}>{w}</li>)}</ul></div> : null}
      {rows.map((row, i) => {
        const twin = found.duplicates.find((d) => d.index === i);
        const refusal = row.error instanceof ApiError && (row.error.code === 'duplicate' || row.error.code === 'similar') ? { code: row.error.code, id: (row.error.details as { id?: string } | undefined)?.id } : null;
        return (
          <section key={i} className="stack" aria-label={row.job.title || `Job ${i + 1}`}>
            {rows.length > 1 ? <label className="check"><input type="checkbox" checked={row.keep} disabled={row.saved} onChange={(e) => change(i, { keep: e.target.checked })} /><strong>{row.job.title || `Job ${i + 1}`}</strong><span className="muted">{row.job.employer}</span></label> : null}
            {twin && !refusal ? <p className="note warn-edge">{twin.reason} <button type="button" className="link" onClick={() => goTo(twin.job_id)}>Open the saved one</button>{rows.length === 1 && !row.keep ? <> or <button type="button" className="link" onClick={() => change(i, { keep: true })}>keep this one too</button></> : null}</p> : null}
            {refusal ? <div className="note warn-edge stack" role="alert"><p>{(row.error as Error).message} {refusal.id ? <button type="button" className="link" onClick={() => goTo(refusal.id!)}>Open it</button> : null}</p>{refusal.code === 'similar' ? <label className="check"><input type="checkbox" checked={row.allow} onChange={(e) => change(i, { allow: e.target.checked })} />This is a different job. Save it as well.</label> : null}</div> : <InlineError error={row.error} />}
            {row.saved ? <p className="muted">Saved.</p> : rows.length === 1 ? <JobFields job={row.job} change={(patch) => change(i, { job: { ...row.job, ...patch } })} skills={skills.data?.items ?? []} />
              : <details><summary>Check the details</summary><div style={{ paddingTop: 12 }}><JobFields job={row.job} change={(patch) => change(i, { job: { ...row.job, ...patch } })} skills={skills.data?.items ?? []} /></div></details>}
          </section>);
      })}
      {!rows.length ? <p>No job was found in that text.</p> : null}
      <InlineError error={save.error} />
      <div className="row wrap"><Button type="submit" variant="primary" why={!chosen.length ? 'Choose at least one job' : (unfinished ?? (save.isPending && 'Saving'))}>Save {plural(chosen.length, 'job')}</Button><Button onClick={back}>Back</Button></div>
    </form>
  );
}
