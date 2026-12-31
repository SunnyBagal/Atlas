// Synthetic career data and an in-memory `/career` that follows contract v2. Every employer here is invented.
import type * as C from '@/api/career';
import type * as T from '@/api/types';
import { scoreWith, total } from '@/features/career/scoring';
import * as core from './core';
import { ago, DAY, Fail, fakeHash, find, type On, page, scenario, uid } from './util';

const fresh = scenario() === 'fresh';
const now = () => new Date().toISOString();
const dayFrom = (days: number) => new Intl.DateTimeFormat('sv-SE').format(new Date(Date.now() + days * 86_400_000));

const empty: C.Profile = { version: 1, headline: '', target_roles: [], seniority: null, locations: [], work_modes: [], eligibility: [], compensation_note: null, constraints: [], links: [], completeness: { missing: [] } };
export const profile: C.Profile = fresh ? empty : {
  ...empty, headline: 'ML engineer who builds and tests LLM evaluation systems', target_roles: ['ML engineer', 'LLM evaluation engineer'], seniority: 'mid', locations: ['Pune'], work_modes: ['remote', 'hybrid'],
  eligibility: [{ region: 'India', status: 'yes', note: '' }, { region: 'Germany', status: 'unknown', note: 'Would need a work visa' }], constraints: ['No relocation before July'], links: [{ label: 'Portfolio', url: 'https://example.com/portfolio' }],
};
const missing = (p: C.Profile) => [['headline', p.headline], ['target roles', p.target_roles.length], ['level', p.seniority], ['locations', p.locations.length], ['work modes', p.work_modes.length], ['work eligibility', p.eligibility.length], ['compensation', p.compensation_note], ['links', p.links.length]].filter(([, v]) => !v).map(([k]) => String(k));

type StoredEvidence = C.Evidence & { skill_ids: string[] };
export const evidence: StoredEvidence[] = fresh ? [] : [
  { id: 'cev-1', kind: 'link', title: 'Paired scorer for LLM outputs', artifact_id: null, url: 'https://example.com/portfolio/scorer', note: 'Compares two prompt versions on the same cases.', source_agent: null, confirmed_at: ago(9 * DAY), created_at: ago(9 * DAY), skill_ids: ['csk-2'] },
  { id: 'cev-2', kind: 'owner', title: 'Built the nightly data checks at Halden Data', artifact_id: null, url: null, note: 'Python and SQL.', source_agent: null, confirmed_at: null, created_at: ago(4 * DAY), skill_ids: ['csk-3'] },
];
const skills: { id: string; version: number; name: string; claimed: boolean }[] = fresh ? [] : [['csk-1', 'PyTorch', true], ['csk-2', 'LLM evaluation', true], ['csk-3', 'Python', true], ['csk-4', 'Distributed training', false], ['csk-5', 'SQL', true]].map(([id, name, claimed]) => ({ id: String(id), version: 1, name: String(name), claimed: Boolean(claimed) }));
const strip = ({ skill_ids: _ids, ...e }: StoredEvidence): C.Evidence => e;
const skillOf = (s: (typeof skills)[number]): C.CareerSkill => {
  const own = evidence.filter((e) => e.skill_ids.includes(s.id));
  return { id: s.id, version: s.version, name: s.name, level: own.some((e) => e.confirmed_at) ? 'evidenced' : s.claimed || own.length ? 'claimed' : 'unverified', evidence: own.map(strip) };
};

const RESUME = `# Résumé

## Halden Data, data engineer, 2022 to 2026

- Built nightly data checks in Python and SQL
- Trained and served text classifiers with PyTorch
- Wrote a paired scorer that compares two prompt versions

## Education

- BE in computer engineering, 2022`;
const claimsOf = (content: string): C.Claim[] => content.split('\n').filter((l) => l.startsWith('- ')).map((l) => ({ id: uid('clm'), text: l.slice(2), status: 'unconfirmed', evidence_ids: [] }));
const versionOf = (number: number, content: string, reason: string, at = now()) => ({ id: uid('rsv'), number, sha256: fakeHash(content), created_at: at, reason });
const newResume = (name: string, content: string, at = now()): C.Resume => { const v = versionOf(1, content, 'First version', at); return { id: uid('res'), name, versions: [v], current: { id: v.id, content_md: content, claims: claimsOf(content) } }; };
export const resumes: C.Resume[] = fresh ? [] : [newResume('General résumé', RESUME, ago(12 * DAY))];
if (resumes[0]) { resumes[0].id = 'res-1'; resumes[0].current.claims[0]!.status = 'confirmed'; resumes[0].current.claims[2]!.status = 'confirmed'; resumes[0].current.claims[2]!.evidence_ids = ['cev-1']; }

type Need = [text: string, kind: 'required' | 'preferred', skill: string | null, years?: number];
const job = (id: string, title: string, employer: string, needs: Need[], patch: Partial<C.Job> = {}): C.Job => ({
  id, version: 1, title, employer, location: 'Pune', work_mode: 'hybrid', seniority: 'mid', source_url: `https://example.com/jobs/${id}`, source_name: 'Pasted text', external_id: null, posted_on: dayFrom(-12), closes_on: null,
  checked_at: ago(3 * DAY), availability: 'open', stale: false, compensation: null, description: `${employer} is looking for a ${title.toLowerCase()}.\n\nYou will work with the evaluation team and report to its lead.`,
  requirements: needs.map(([text, kind, skill_id, years], i) => ({ id: `${id}-r${i + 1}`, text, kind, skill_id, years: years ?? null })), eligibility_note: 'Right to work in India', is_demo: true, match: null, application_id: null, ...patch,
});
export const jobs: C.Job[] = fresh ? [] : [
  job('job-1', 'LLM evaluation engineer', 'Corvid Labs', [['Built evaluation sets for language models', 'required', 'csk-2'], ['Strong Python', 'required', 'csk-3', 3], ['Working knowledge of PyTorch', 'required', 'csk-1'], ['Has trained on more than one GPU', 'preferred', 'csk-4']], { closes_on: dayFrom(16) }),
  job('job-2', 'Machine learning engineer', 'Tessel Health', [['Trains and serves PyTorch models', 'required', 'csk-1', 4], ['SQL for analysis', 'required', 'csk-5'], ['Experience in a regulated field', 'preferred', null]], { location: 'Bengaluru', work_mode: 'onsite', seniority: 'senior' }),
  job('job-3', 'Applied research engineer', 'Nordlicht KI', [['Distributed training of large models', 'required', 'csk-4'], ['PyTorch', 'required', 'csk-1'], ['Published work', 'preferred', null]], { location: 'Berlin', work_mode: 'hybrid', seniority: null, eligibility_note: 'Right to work in Germany', availability: 'unknown', checked_at: null }),
  job('job-4', 'ML platform engineer', 'Quarry Systems', [['Python services in production', 'required', 'csk-3'], ['Kubernetes', 'required', null]], { closes_on: dayFrom(-5), stale: true, work_mode: 'remote', location: null }),
  job('job-5', 'Data scientist, language', 'Merrow Press', [['SQL', 'required', 'csk-5'], ['Text classification', 'required', 'csk-1']], { availability: 'open', checked_at: ago(21 * DAY), stale: true, compensation: 'INR 28 to 34 lakh a year', work_mode: 'remote' }),
];
export const criteria: C.Criteria = { version: 1, weights: { skills: 40, scope: 20, location: 15, learning: 15, preference: 10 } };

const matches: C.Match[] = [];
const stateOf = (r: C.Requirement): C.RequirementState => { const s = skills.find((x) => x.id === r.skill_id); if (!s) return /kubernetes/i.test(r.text) ? 'gap' : 'unknown'; const { level } = skillOf(s); return level === 'evidenced' ? 'evidence' : level === 'claimed' ? 'claimed' : 'unknown'; };
const confirmed = (id: string | null) => evidence.filter((e) => e.confirmed_at && id && e.skill_ids.includes(id)).map((e) => e.id);
function evaluate(j: C.Job): C.Match {
  const requirements = j.requirements.map((r) => ({ requirement_id: r.id, state: stateOf(r), evidence_ids: confirmed(r.skill_id) }));
  const known = requirements.map((r, i) => ({ state: r.state, w: j.requirements[i]!.kind === 'required' ? 2 : 1 })).filter((r) => r.state !== 'unknown');
  const worth = { evidence: 1, claimed: 0.5, gap: 0, unknown: 0 };
  const skillScore = known.length ? known.reduce((a, r) => a + r.w * worth[r.state], 0) / known.reduce((a, r) => a + r.w, 0) : null;
  const region = profile.eligibility.find((e) => j.eligibility_note?.toLowerCase().includes(e.region.toLowerCase()));
  const closed = j.closes_on !== null && j.closes_on < dayFrom(0);
  const hard: C.HardCheck[] = [
    { name: 'eligibility', status: !region || region.status === 'unknown' ? 'unknown' : region.status === 'yes' ? 'ok' : 'fail', reason: !region ? 'The listing or your profile does not say.' : region.status === 'unknown' ? `Your profile says ${region.region} is unknown.` : `Your profile says ${region.status} for ${region.region}.` },
    { name: 'availability', status: j.availability === 'closed' ? 'fail' : j.availability === 'unknown' || j.stale ? 'unknown' : 'ok', reason: j.availability === 'closed' ? 'You marked it closed.' : j.availability === 'unknown' ? 'You have not checked that it is open.' : j.stale ? 'Your last check is out of date.' : 'You checked that it is open.' },
    { name: 'deadline', status: j.closes_on === null ? 'ok' : closed ? 'fail' : 'ok', reason: j.closes_on === null ? 'The listing gives no closing date.' : closed ? `It closed on ${j.closes_on}.` : `It closes on ${j.closes_on}.` },
  ];
  const levels = ['junior', 'mid', 'senior', 'staff'];
  const gap = j.seniority && profile.seniority ? Math.abs(levels.indexOf(j.seniority) - levels.indexOf(profile.seniority)) : null;
  const modeOk = j.work_mode && profile.work_modes.length ? profile.work_modes.includes(j.work_mode) : null;
  const near = j.work_mode === 'remote' || (j.location && profile.locations.includes(j.location));
  const wanted = profile.target_roles.some((r) => r.toLowerCase() === j.title.toLowerCase());
  const learn = known.filter((r) => r.state === 'gap').length;
  const components: C.MatchComponent[] = [
    { name: 'skills', weight: criteria.weights.skills, score: skillScore, reason: skillScore === null ? 'No requirement is linked to one of your skills.' : `${known.filter((r) => r.state === 'evidence').length} of ${known.length} known requirements have confirmed evidence.`, evidence_ids: [...new Set(requirements.flatMap((r) => r.evidence_ids))] },
    { name: 'scope', weight: criteria.weights.scope, score: gap === null ? null : [1, 0.5, 0, 0][gap]!, reason: gap === null ? 'The listing or your profile gives no level.' : gap === 0 ? 'The level is the same as yours.' : `The listing asks for ${j.seniority}, and your profile says ${profile.seniority}.`, evidence_ids: [] },
    { name: 'location', weight: criteria.weights.location, score: modeOk === null ? null : (modeOk ? 0.5 : 0) + (near ? 0.5 : 0), reason: modeOk === null ? 'The work mode is not known.' : `${modeOk ? 'A work mode you want' : 'Not a work mode you want'}, ${near ? 'and the place fits.' : 'and the place is not on your list.'}`, evidence_ids: [] },
    { name: 'learning', weight: criteria.weights.learning, score: known.length ? (learn ? 1 : 0.4) : null, reason: known.length ? (learn ? `${learn} requirement would teach you something new.` : 'It mostly uses what you already know.') : 'No requirement is linked to one of your skills.', evidence_ids: [] },
    { name: 'preference', weight: criteria.weights.preference, score: profile.target_roles.length ? (wanted ? 1 : 0.3) : null, reason: profile.target_roles.length ? (wanted ? 'It is one of your target roles.' : 'It is not one of your target roles.') : 'Your profile has no target roles.', evidence_ids: [] },
  ];
  const score = scoreWith(components, hard, criteria.weights);
  const weakest = j.requirements.find((r) => r.kind === 'required' && stateOf(r) === 'gap') ?? j.requirements.find((r) => stateOf(r) === 'claimed');
  const blocked = hard.filter((h) => h.status !== 'ok');
  return {
    id: uid('mat'), job_id: j.id, created_at: now(), stale: false, hard, components, fit: score.fit, confidence: score.confidence, requirements, recommendation: score.recommendation,
    reasons: [...blocked.map((h) => h.reason), ...(score.fit === null ? ['Nothing in this listing could be scored yet.'] : [`${known.filter((r) => r.state === 'evidence').length} of ${j.requirements.length} requirements have confirmed evidence.`])],
    closing_step: score.recommendation === 'stretch' && weakest ? `Show evidence for "${weakest.text}".` : null,
  };
}
const summary = (m: C.Match): C.MatchSummary => ({ id: m.id, fit: m.fit, confidence: m.confidence, recommendation: m.recommendation, stale: m.stale });
const runMatch = (j: C.Job) => { const m = evaluate(j); matches.push(m); j.match = summary(m); return m; };
/** Weights, profile, skills or the job changed, so earlier results may no longer hold. */
const outdate = (jobId?: string) => { for (const m of matches) if (!jobId || m.job_id === jobId) m.stale = true; for (const j of jobs) if (j.match && (!jobId || j.id === jobId)) j.match.stale = true; };
for (const id of ['job-1', 'job-2', 'job-3', 'job-4']) { const j = jobs.find((x) => x.id === id); if (j) runMatch(j); }

const application = (id: string, j: C.Job, events: [C.Stage, number][], patch: Partial<C.Application> = {}): C.Application => {
  j.application_id = id;
  const applied = events.find(([to]) => to === 'applied');
  return { id, version: 1, job: { id: j.id, title: j.title, employer: j.employer }, status: events.at(-1)![0], applied_on: applied ? dayFrom(applied[1]) : null, follow_up_on: null, notes: '', drafts: [], events: events.map(([to, d], i) => ({ id: uid('aev'), from: events[i - 1]?.[0] ?? null, to, on: dayFrom(d), note: '', undone: false, created_at: ago(-d * DAY) })), ...patch };
};
const extra = (id: string, title: string, employer: string) => job(id, title, employer, [], { description: '', source_url: null });
if (!fresh) jobs.push(extra('job-6', 'Evaluation scientist', 'Pallas Research'), extra('job-7', 'NLP engineer', 'Ferrow Bank'));
export const applications: C.Application[] = fresh ? [] : [
  application('app-1', jobs[0]!, [['saved', -4], ['preparing', -2]]),
  application('app-2', jobs[5]!, [['saved', -20], ['applied', -15], ['interview', -3]], { follow_up_on: dayFrom(2), notes: 'Second call covers evaluation design.' }),
  application('app-3', jobs[6]!, [['saved', -30], ['applied', -25]], { follow_up_on: dayFrom(-1) }),
];
const drafts: (C.Draft & { application_id: string; base: string })[] = [];
const change = (before: string, after: string, claim_status: C.Change['claim_status'], reason: string, evidence_ids: string[] = []): C.Change => ({ id: uid('chg'), before, after, claim_status, reason, evidence_ids, decision: null });
function propose(kind: C.DraftKind, app: C.Application, resume: C.Resume): Pick<C.Draft, 'content_md' | 'changes'> {
  const changes = kind === 'resume'
    ? [
      change('- Wrote a paired scorer that compares two prompt versions', '- Wrote a paired scorer that compares two prompt versions on the same cases, for LLM evaluation', 'supported', 'Says "on the same cases", as your confirmed evidence does.', evidence.filter((e) => e.id === 'cev-1').map((e) => e.id)),
      change('- Trained and served text classifiers with PyTorch', '- Trained and served 12 text classifiers with PyTorch, cutting latency by 40%', 'unsupported', 'The numbers 12 and 40% are in neither the résumé nor confirmed evidence.'),
    ]
    : [change('', `I have built paired evaluations of language models, and I would like to do that work at ${app.job.employer}.`, 'supported', 'Uses only your confirmed claim.'), change('', `I led the evaluation team at ${app.job.employer}'s partner.`, 'unsupported', 'No team lead role is in the résumé or confirmed evidence.')];
  const content = kind === 'resume' ? changes.reduce((text, c) => text.replace(c.before, c.after), resume.current.content_md) : `Hello,\n\n${changes.map((c) => c.after).join('\n\n')}\n\nThank you for reading.`;
  return { content_md: content, changes: changes.filter((c) => content.includes(c.after)) };
}
const publicDraft = ({ application_id: _a, base: _b, ...d }: (typeof drafts)[number]): C.Draft => d;
const draftSummary = (d: C.Draft) => ({ id: d.id, kind: d.kind, status: d.status });

export const interviews: C.Interview[] = [];
const BANK: [string, C.Question['kind'], string[]][] = [
  ['Two prompts are scored on the same 48 cases. Why compare them case by case instead of comparing two averages?', 'concept', ['Says the cases are paired', 'Explains what pairing removes', 'Names a case where the averages mislead']],
  ['Design an evaluation that decides whether a new résumé-editing prompt may ship. What do you measure, and what blocks it?', 'design', ['States the decision first', 'Names a failure that always blocks', 'Says how many cases are enough']],
  ['Tell me about a time your measurement turned out to be wrong. What did you change?', 'behavioral', ['Describes one real situation', 'Says how the error was found', 'Says what changed after']],
  ['A judge model agrees with people 82% of the time. What else do you need to know before you trust it?', 'concept', ['Asks about agreement by chance', 'Asks which cases disagree', 'Asks who the people are']],
];
const share = (from: T.AgentSlug, to: T.AgentSlug, title: string, note: string, kind: string, content: string) => {
  const artifact: T.Artifact = { id: uid('art'), agent: 'vector', kind, title, mime: 'text/markdown', size: content.length, sha256: fakeHash(content), is_demo: true, created_at: now(), run_id: null };
  core.artifacts.unshift(artifact); core.contents[artifact.id] = content;
  return core.askToShare({ from, to, title, note, artifact_ids: [artifact.id] });
};
const field = (text: string, name: string) => new RegExp(`^${name}\\s*:\\s*(.+)$`, 'im').exec(text)?.[1]?.trim() ?? null;
const modeOf = (text: string | null | undefined): C.WorkMode | null => (/remote/i.test(text ?? '') ? 'remote' : /hybrid/i.test(text ?? '') ? 'hybrid' : /on-?\s?site/i.test(text ?? '') ? 'onsite' : null);
const needsIn = (rows: string[]) => rows.map((text) => ({ text, kind: /prefer|nice|bonus/i.test(text) ? 'preferred' as const : 'required' as const, skill_id: skills.find((s) => text.toLowerCase().includes(s.name.toLowerCase()))?.id ?? null, years: /(\d+)\+? years/.exec(text) ? Number(/(\d+)\+? years/.exec(text)![1]) : null }));
const blank = (title: string, employer: string): C.JobInput => ({ title, employer, location: null, work_mode: null, seniority: null, source_url: null, source_name: 'Pasted text', external_id: null, posted_on: null, closes_on: null, compensation: null, description: '', requirements: [], eligibility_note: null });
export function parseText(text: string): C.JobInput {
  const rows = text.split('\n').map((l) => l.trim());
  return {
    ...blank(field(text, 'title') ?? rows.find(Boolean) ?? '', field(text, 'company') ?? field(text, 'employer') ?? ''), location: field(text, 'location'), work_mode: modeOf(text), seniority: field(text, 'level')?.toLowerCase() ?? null, source_url: /https?:\/\/\S+/.exec(text)?.[0] ?? null,
    closes_on: /\d{4}-\d{2}-\d{2}/.exec(field(text, 'closes') ?? '')?.[0] ?? null, compensation: field(text, 'salary'), eligibility_note: field(text, 'eligibility'), description: text, requirements: needsIn(rows.filter((r) => /^[-*•]\s/.test(r)).map((r) => r.slice(2).trim())),
  };
}
const twin = (j: C.JobInput) => jobs.find((x) => (j.external_id && x.external_id === j.external_id && x.source_name === j.source_name) || (j.source_url && x.source_url === j.source_url));
const similar = (j: C.JobInput) => jobs.find((x) => [x.title, x.employer, x.location ?? ''].join('|').toLowerCase() === [j.title, j.employer, j.location ?? ''].join('|').toLowerCase());
const versioned = <R extends { version: number }>(record: R, body: Record<string, unknown>) => { if (body.version !== record.version) throw new Fail(409, 'version_conflict', 'This was changed somewhere else. Reload it and try again.'); Object.assign(record, body, { version: record.version + 1 }); return record; };

export const hits = (): T.SearchHit[] => [
  ...jobs.map((j) => ({ kind: 'job', id: j.id, title: j.title, snippet: j.employer, agent: 'vector' as const, href: `/vector/opportunities/${j.id}` })),
  ...resumes.map((r) => ({ kind: 'resume', id: r.id, title: r.name, snippet: '', agent: 'vector' as const, href: `/vector/documents/${r.id}` })),
];

const settle = (a: C.Application) => { const live = a.events.filter((e) => !e.undone); a.status = live.at(-1)?.to ?? 'saved'; a.applied_on = live.findLast((e) => e.to === 'applied')?.on ?? null; a.version++; return a; };
export function register(on: On) {
  on('GET', '/career/profile', () => ({ ...profile, completeness: { missing: missing(profile) } }));
  on('PUT', '/career/profile', ({ body }) => { if ('completeness' in body) throw new Fail(422, 'validation_error', 'Invalid request'); versioned(profile, body); outdate(); return { ...profile, completeness: { missing: missing(profile) } }; });
  on('GET', '/career/skills', () => page(skills.map(skillOf)));
  on('POST', '/career/skills', ({ body }) => {
    const name = String(body.name).trim();
    if (skills.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw new Fail(409, 'duplicate', `${name} is already on your list.`);
    const s = { id: uid('csk'), version: 1, name, claimed: true }; skills.push(s); outdate(); return skillOf(s);
  });
  on('DELETE', '/career/skills/:id', ({ params }) => { skills.splice(skills.indexOf(find(skills, params[0], 'skill')), 1); outdate(); return null; });
  on('GET', '/career/evidence', () => page(evidence.map(strip)));
  on('POST', '/career/evidence', ({ body }) => {
    const ids = body.skill_ids as string[];
    const old = body.artifact_id ? evidence.find((e) => e.artifact_id === body.artifact_id && ids.every((i) => e.skill_ids.includes(i))) : undefined;
    if (old) return strip(old);
    const artifact = body.artifact_id ? find(core.artifacts, String(body.artifact_id), 'artifact') : null;
    if (artifact && artifact.agent !== 'vector' && !core.handoffs.some((h) => h.to === 'vector' && ['accepted', 'completed'].includes(h.status) && h.artifact_ids.includes(artifact.id))) throw new Fail(403, 'forbidden', 'This work was not shared with Vector.');
    const e: StoredEvidence = { id: uid('cev'), kind: body.kind as 'link', title: String(body.title), artifact_id: artifact?.id ?? null, url: (body.url as string) ?? null, note: String(body.note ?? ''), source_agent: artifact?.agent ?? null, confirmed_at: null, created_at: now(), skill_ids: ids };
    evidence.unshift(e); outdate(); return strip(e);
  });
  on('POST', '/career/evidence/:id/confirm', ({ params }) => { const e = find(evidence, params[0], 'evidence item'); e.confirmed_at = now(); outdate(); return strip(e); });
  on('DELETE', '/career/evidence/:id', ({ params }) => { evidence.splice(evidence.indexOf(find(evidence, params[0], 'evidence item')), 1); outdate(); return null; });
  on('GET', '/career/inbox', () => ({ items: core.handoffs.filter((h) => h.to === 'vector' && h.status === 'accepted' && !h.artifact_ids.every((a) => evidence.some((e) => e.artifact_id === a))).map((h): C.InboxItem => ({ handoff_id: h.id, from: h.from, note: h.note, artifacts: core.artifacts.filter((a) => h.artifact_ids.includes(a.id)) })) }));

  on('GET', '/career/resumes', () => page(resumes));
  on('POST', '/career/resumes', ({ body }) => { const r = newResume(String(body.name), String(body.content_md)); resumes.unshift(r); return r; });
  on('GET', '/career/resumes/:id', ({ params }) => find(resumes, params[0], 'résumé'));
  on('POST', '/career/resumes/:id/versions', ({ params, body }) => {
    const r = find(resumes, params[0], 'résumé'); const content = String(body.content_md);
    const v = versionOf(r.versions.length + 1, content, String(body.reason)); const old = r.current.claims;
    r.versions.unshift(v);
    r.current = { id: v.id, content_md: content, claims: claimsOf(content).map((c) => { const same = old.find((o) => o.text === c.text); return same ? { ...c, status: same.status, evidence_ids: same.evidence_ids } : c; }) };
    return r;
  });
  on('PATCH', '/career/claims/:id', ({ params, body }) => Object.assign(find(resumes.flatMap((r) => r.current.claims), params[0], 'claim'), body));

  on('POST', '/career/jobs/parse', ({ body }) => {
    const warnings: string[] = []; let found: C.JobInput[];
    if (body.csv !== undefined) {
      const [head = '', ...rows] = String(body.csv).trim().split('\n'); const names = head.split(',').map((h) => h.trim().toLowerCase());
      if (!names.includes('title') || !names.includes('employer')) throw new Fail(422, 'validation_error', 'The first row must name at least the columns title and employer.');
      found = rows.map((row) => { const cells = row.split(','); const get = (n: string) => cells[names.indexOf(n)]?.trim() || null; return { ...blank(get('title') ?? '', get('employer') ?? ''), location: get('location'), work_mode: modeOf(get('work_mode')), source_url: get('source_url'), source_name: 'CSV file' }; });
    } else found = [parseText(String(body.text))];
    found.forEach((j, i) => { for (const [k, v] of [['title', j.title], ['employer', j.employer], ['closing date', j.closes_on]] as const) if (!v) warnings.push(`${found.length > 1 ? `Row ${i + 1}: ` : ''}no ${k} found.`); });
    return { jobs: found, warnings, duplicates: found.flatMap((j, index) => { const t = twin(j) ?? similar(j); return t ? [{ index, job_id: t.id, reason: twin(j) ? 'The same listing is already saved.' : 'Same employer, title and location.' }] : []; }) } satisfies C.Parsed;
  });
  on('GET', '/career/jobs', ({ search }) => {
    const text = (search.get('q') ?? '').toLowerCase(); const rec = search.get('recommendation'); const status = search.get('status');
    return page(jobs.filter((j) => `${j.title} ${j.employer} ${j.location ?? ''}`.toLowerCase().includes(text) && (!rec || j.match?.recommendation === rec) && (!status || j.availability === status)));
  });
  on('POST', '/career/jobs', ({ body }) => {
    const { allow_similar, ...input } = body as unknown as C.JobInput & { allow_similar?: boolean };
    const same = twin(input); if (same) throw new Fail(409, 'duplicate', 'This listing is already saved.', { id: same.id });
    const like = similar(input); if (like && !allow_similar) throw new Fail(409, 'similar', 'A job with the same employer, title and location is already saved.', { id: like.id });
    const j: C.Job = { ...input, id: uid('job'), version: 1, requirements: input.requirements.map((r) => ({ ...r, id: uid('req') })), checked_at: null, availability: 'unknown', stale: false, is_demo: false, match: null, application_id: null };
    jobs.unshift(j); return j;
  });
  on('GET', '/career/jobs/:id', ({ params }) => find(jobs, params[0], 'job'));
  on('PATCH', '/career/jobs/:id', ({ params, body }) => { const j = versioned(find(jobs, params[0], 'job'), body); j.requirements = j.requirements.map((r) => ({ ...r, id: r.id ?? uid('req') })); outdate(j.id); return j; });
  on('POST', '/career/jobs/:id/check', ({ params, body }) => { const j = find(jobs, params[0], 'job'); Object.assign(j, { availability: body.availability, checked_at: now(), stale: j.closes_on !== null && j.closes_on < dayFrom(0), version: j.version + 1 }); outdate(j.id); return j; });
  on('GET', '/career/criteria', () => criteria);
  on('PUT', '/career/criteria', ({ body }) => { if (total(body.weights as C.Weights) !== 100) throw new Fail(422, 'validation_error', 'The weights must add up to 100.'); versioned(criteria, body); outdate(); return criteria; });
  on('POST', '/career/jobs/:id/match', ({ params }) => runMatch(find(jobs, params[0], 'job')));
  on('GET', '/career/matches/compare', ({ search }) => ({ a: find(matches, search.get('a') ?? '', 'match'), b: find(matches, search.get('b') ?? '', 'match') }));
  on('GET', '/career/matches/:id', ({ params }) => find(matches, params[0], 'match'));

  on('GET', '/career/applications', () => page(applications));
  on('POST', '/career/applications', ({ body }) => { const j = find(jobs, String(body.job_id), 'job'); const old = applications.find((a) => a.job.id === j.id); if (old) return old; const a = application(uid('app'), j, [['saved', 0]]); applications.unshift(a); return a; });
  on('GET', '/career/applications/:id', ({ params }) => find(applications, params[0], 'application'));
  on('PATCH', '/career/applications/:id', ({ params, body }) => versioned(find(applications, params[0], 'application'), body));
  on('POST', '/career/applications/:id/events', ({ params, body }) => {
    const a = find(applications, params[0], 'application');
    if (a.status === 'rejected' || a.status === 'withdrawn') throw new Fail(409, 'invalid_state', `This application is ${a.status}. Undo that step to move it.`);
    if (String(body.on) > new Intl.DateTimeFormat('sv-SE').format(new Date())) throw new Fail(422, 'validation_error', 'The date cannot be in the future.');
    if (body.to === a.status) throw new Fail(409, 'invalid_state', `It is already ${a.status}.`);
    a.events.push({ id: uid('aev'), from: a.status, to: body.to as C.Stage, on: String(body.on), note: String(body.note ?? ''), undone: false, created_at: now() });
    return settle(a);
  });
  on('POST', '/career/applications/:id/undo', ({ params }) => {
    const a = find(applications, params[0], 'application'); const last = a.events.findLast((e) => !e.undone && e.from !== null);
    if (!last) throw new Fail(409, 'invalid_state', 'There is nothing to undo.');
    last.undone = true; return settle(a);
  });
  on('POST', '/career/applications/:id/drafts', ({ params, body }) => {
    const a = find(applications, params[0], 'application'); const resume = find(resumes, String(body.resume_id), 'résumé'); const kind = body.kind as C.DraftKind;
    const run = core.run(uid('run'), 'vector', `Draft for ${a.job.employer}`, 'running', 0, { kind: 'career_draft' }); core.runs.unshift(run);
    const d: (typeof drafts)[number] = { id: uid('drf'), version: 1, kind, status: 'generating', base_version_id: resume.current.id, content_md: '', changes: [], provider: 'mock', model: 'mock-1', is_mock: true, application_id: a.id, base: resume.current.content_md };
    drafts.unshift(d); a.drafts.unshift({ ...draftSummary(d), created_at: now() });
    setTimeout(() => { Object.assign(d, propose(kind, a, resume), { status: 'review' }); Object.assign(run, { status: 'succeeded', finished_at: now(), duration_ms: 900 }); Object.assign(a.drafts.find((x) => x.id === d.id)!, draftSummary(d)); }, import.meta.env.MODE === 'test' ? 20 : 900);
    return { draft: publicDraft(d), run };
  });
  on('GET', '/career/drafts/:id', ({ params }) => publicDraft(find(drafts, params[0], 'draft')));
  on('PATCH', '/career/drafts/:id', ({ params, body }) => publicDraft(versioned(find(drafts, params[0], 'draft'), body)));
  on('POST', '/career/drafts/:id/changes/:change', ({ params, body }) => {
    const d = find(drafts, params[0], 'draft'); const c = find(d.changes, params[1], 'change');
    if (d.status === 'final') throw new Fail(409, 'invalid_state', 'This draft is final.');
    if (body.decision === 'accept' && c.claim_status === 'unsupported' && !body.confirm_claim) throw new Fail(422, 'claim_not_confirmed', 'Confirm that this claim is true before you accept it.');
    const [from, to] = body.decision === 'reject' ? [c.after, c.before] : [c.before, c.after];
    if (c.decision !== body.decision && !(c.decision === null && body.decision === 'accept')) d.content_md = from ? d.content_md.replace(from, to) : `${d.content_md}\n\n${to}`;
    c.decision = body.decision as 'accept'; d.version++; return publicDraft(d);
  });
  on('POST', '/career/drafts/:id/finalize', ({ params }) => {
    const d = find(drafts, params[0], 'draft'); const open = d.changes.filter((c) => !c.decision).length;
    if (open) throw new Fail(409, 'invalid_state', `Decide the remaining ${open} changes first.`);
    d.status = 'final'; const a = find(applications, d.application_id, 'application'); Object.assign(a.drafts.find((x) => x.id === d.id)!, draftSummary(d));
    const artifact: T.Artifact = { id: uid('art'), agent: 'vector', kind: `career_${d.kind}`, title: `${d.kind === 'resume' ? 'Résumé' : d.kind === 'cover' ? 'Cover letter' : 'Message'} for ${a.job.employer}`, mime: 'text/markdown', size: d.content_md.length, sha256: fakeHash(d.content_md), is_demo: true, created_at: now(), run_id: null };
    core.artifacts.unshift(artifact); core.contents[artifact.id] = d.content_md; return artifact;
  });

  on('GET', '/career/interviews', () => page(interviews));
  on('GET', '/career/interviews/:id', ({ params }) => find(interviews, params[0], 'interview'));
  on('POST', '/career/interviews', ({ body }) => {
    const i: C.Interview = { id: uid('int'), status: 'ready', job_id: (body.job_id as string) ?? null, skill_id: (body.skill_id as string) ?? null, rubric_version: 1, created_at: now(), questions: [] }; interviews.unshift(i);
    i.questions = Array.from({ length: Number(body.count) }, (_, n) => ({ id: uid('qst'), prompt: BANK[n % BANK.length]![0], kind: BANK[n % BANK.length]![1], answer: null, feedback: null }));
    return { interview: i, run: null };
  });
  on('POST', '/career/interviews/:id/answers', ({ params, body }) => {
    const i = find(interviews, params[0], 'interview'); const x = find(i.questions, String(body.question_id), 'question'); x.answer = String(body.text);
    x.feedback = { criteria: BANK.find(([p]) => p === x.prompt)![2].map((name) => ({ name, met: null, note: 'Not graded: the mock model cannot judge an answer.' })), explanation: 'A strong answer covers each point above in your own words, with one concrete example.', exercise_hint: x.kind === 'concept' ? 'Work through the paired comparison lesson in Forge.' : null, graded_by: 'self' };
    return { interview: i, run: null };
  });

  on('GET', '/career/gaps', () => {
    const rows = new Map<string, C.Gap>();
    for (const j of jobs) for (const r of j.requirements) {
      const state = stateOf(r); if (state === 'evidence') continue;
      const name = skills.find((s) => s.id === r.skill_id)?.name ?? r.text; const row = rows.get(name) ?? { skill: name, jobs: 0, required: 0, state, job_ids: [] };
      if (!row.job_ids.includes(j.id)) { row.job_ids.push(j.id); row.jobs++; if (r.kind === 'required') row.required++; }
      rows.set(name, row);
    }
    return { items: [...rows.values()].toSorted((a, b) => b.required - a.required || b.jobs - a.jobs) };
  });
  on('POST', '/career/gaps/request', ({ body }) => share('vector', 'forge', `Learn ${String(body.skill)}`, String(body.note), 'learning_request', `# Learn ${String(body.skill)}\n\n${String(body.note)}`));
  on('POST', '/career/applications/:id/share', ({ params, body }) => { const a = find(applications, params[0], 'application'); return share('vector', 'helm', `${a.job.title} at ${a.job.employer}`, String(body.note), 'application_summary', `# ${a.job.title} at ${a.job.employer}\n\nStatus: ${a.status}. Follow up: ${a.follow_up_on ?? 'not set'}.`); });
  on('GET', '/career/stats', () => {
    const reached = (s: C.Stage) => applications.filter((a) => a.events.some((e) => !e.undone && e.to === s)).length;
    const applied = reached('applied'); const interviewed = reached('interview'); const responses = applications.filter((a) => a.applied_on && a.events.some((e) => !e.undone && ['interview', 'offer', 'rejected'].includes(e.to))).length;
    const per = (n: number): C.Rate => ({ value: applied ? n / applied : null, numerator: n, denominator: applied });
    return { period: { from: null, to: null }, saved: applications.length, applied, responses, interviews: interviewed, offers: reached('offer'), response_rate: per(responses), interview_rate: per(interviewed) } satisfies C.Stats;
  });
}
