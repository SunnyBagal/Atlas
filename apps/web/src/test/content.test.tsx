import { readFileSync } from 'node:fs';
import path from 'node:path';
import axe from 'axe-core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setTransport, type WireRequest } from '@/api/client';
import { content } from '@/api/content';
import { chosen, count, diff, fromPoints, sentences, toPoints } from '@/features/content/text';
import { drafts, ideas, publications, slots, snapshots } from '@/fixtures/content';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

const sent: WireRequest[] = [];
beforeAll(() => setTransport((req) => { sent.push(req); return fixtureTransport(req); }));
beforeEach(() => { sent.length = 0; });
afterAll(() => setTransport(null));
const stored = (id: string) => drafts.find((d) => d.id === id)!;
const text = (id: string) => stored(id).blocks.map((b) => b.text);
const field = (name: string) => screen.findByRole<HTMLTextAreaElement>('textbox', { name });
const put = (el: HTMLTextAreaElement, at: number, to = at) => { el.focus(); el.setSelectionRange(at, to); fireEvent.select(el); };
const start = async (texts: string[], idea?: string) => (await content.startDraft({ format: texts.length > 1 ? 'thread' : 'post', ...(idea ? { idea_id: idea } : {}), blocks: texts.map((t) => ({ text: t, alt_text: null })) })).id;
const action = (name: string, post = 0) => screen.getAllByRole('button', { name })[post]!;

const used = (t: string) => count(t, 'post', 280);
describe('counting', () => {
  it('uses the published weights', () => {
    expect(used('a'.repeat(280))).toEqual({ used: 280, limit: 280, over: false, certain: true });
    expect(used('a'.repeat(281)).over).toBe(true);
    expect(used('See https://example.com/a/very/long/address?with=parts.').used).toBe(4 + 23 + 1);
    expect([used('日本').used, used('👩🏽‍💻').used, used('🇮🇳').used, used('e\u0301').used]).toEqual([4, 2, 2, 1]);
  });
  it('says when it is not certain, and has no limit for long formats', () => {
    expect(used('Read example.org today')).toMatchObject({ used: 11 + 23, certain: false });
    expect(used('Version 2.1 is out. It works.').certain).toBe(true);
    expect(count('日本', 'linkedin', 280)).toEqual({ used: 2, limit: null, over: false, certain: true });
  });
  const shared = path.resolve(process.cwd(), '../api/tests/counting_cases.json');
  it('agrees with the examples of the server', () => {
    const cases = JSON.parse(readFileSync(shared, 'utf8')) as { text: string; used: number; certain: boolean; why: string }[];
    expect(cases.length).toBeGreaterThan(5);
    expect(cases.map((c) => { const n = used(c.text); return [c.why, n.used, n.certain]; })).toEqual(cases.map((c) => [c.why, c.used, c.certain]));
  });
});
describe('text', () => {
  it('converts positions after an emoji', () => {
    const t = '👍 ok. Next one.';
    expect([toPoints(t, 3), fromPoints(t, 2), t.slice(fromPoints(t, 6))]).toEqual([2, 3, 'Next one.']);
  });
  it('finds the sentence at the cursor, also before a number', () => {
    const t = 'It ran one by one. 12 passed. Version 2.1 is out.';
    expect(sentences(t).map((s) => s.segment.trim())).toEqual(['It ran one by one.', '12 passed.', 'Version 2.1 is out.']);
    const at = chosen(t, 22, 22)!; expect(t.slice(at.start, at.end)).toBe('12 passed.');
    expect(chosen('   ', 1, 1)).toBeNull();
  });
  it('shows a change word by word and loses nothing', () => {
    const parts = diff('The rule is now simple.', 'The rule is simple.');
    expect(parts.filter((x) => x.kind === 'old').map((x) => x.text)).toEqual(['now ']);
    expect(parts.filter((x) => x.kind !== 'old').map((x) => x.text).join('')).toBe('The rule is simple.');
  });
});

describe('changing one sentence', () => {
  it('shows the difference in place, changes nothing before Accept, and can be undone', async () => {
    const user = userEvent.setup(); const before = '👍 So the rule is now simple. It holds.';
    const id = await start([before]); renderApp(`/signal/studio/${id}`);
    const area = await field('Text'); put(area, 6);
    await user.click(action('Shorten'));
    const box = await screen.findByRole('group', { name: /^Suggested change/ });
    expect(within(box).getByText('From the mock model')).toBeVisible();
    expect(box.querySelector('del')).toHaveTextContent('So the');
    expect(text(id)).toEqual([before]);
    // The server counts code points, so the emoji is one position.
    const body = JSON.parse(String(sent.find((r) => r.path.endsWith('/edit'))!.body)) as { start: number; end: number };
    expect([...before].slice(body.start, body.end).join('')).toBe('👍 So the rule is now simple.');
    await user.keyboard('a');
    await waitFor(() => expect(text(id)).toEqual(['👍 The rule is simple. It holds.']));
    expect(await field('Text')).toHaveFocus();
    await user.click(await screen.findByRole('button', { name: /^Undo/ }));
    await waitFor(() => expect(text(id)).toEqual([before]));
    expect(await field('Text')).toHaveValue(before);
  });
  it('keeps the words of the owner on R', async () => {
    const user = userEvent.setup(); const id = await start(['So the rule is now simple.']); renderApp(`/signal/studio/${id}`);
    put(await field('Text'), 3); await user.click(action('Shorten')); await screen.findByRole('group', { name: /^Suggested change/ });
    await user.keyboard('r');
    expect(await field('Text')).toHaveValue('So the rule is now simple.'); expect(text(id)).toEqual(['So the rule is now simple.']);
  });
  it('does not fit a suggestion onto text that changed elsewhere', async () => {
    const user = userEvent.setup(); const id = await start(['So the rule is now simple.']); renderApp(`/signal/studio/${id}`);
    put(await field('Text'), 3); await user.click(action('Shorten')); await screen.findByRole('group', { name: /^Suggested change/ });
    const d = stored(id); await content.saveBlocks(id, { version: d.version, blocks: [{ id: d.blocks[0]!.id, text: 'Another text.', alt_text: null }] });
    await user.keyboard('a');
    expect(await screen.findByText(/no longer fits/)).toBeVisible(); expect(text(id)).toEqual(['Another text.']);
  });
  it('says why when a passage with a secret is refused', async () => {
    const user = userEvent.setup(); const id = await start([`My key is sk-${'a1'.repeat(10)} today.`]); renderApp(`/signal/studio/${id}`);
    put(await field('Text'), 3); await user.click(action('Make more precise'));
    expect(await screen.findByText(/was not sent to a model/)).toBeVisible();
    expect(screen.getByText('Must be fixed')).toBeVisible(); expect(screen.queryByRole('button', { name: 'It is fine' })).toBeNull();
  });
});

describe('writing', () => {
  it('saves together with ⌘S, and keeps typed text after a conflict', async () => {
    const user = userEvent.setup(); const id = await start(['First.']); renderApp(`/signal/studio/${id}`);
    const area = await field('Text'); await user.type(area, ' Second.'); expect(screen.getByText('Unsaved changes')).toBeVisible();
    await user.keyboard('{Meta>}s{/Meta}'); await waitFor(() => expect(text(id)).toEqual(['First. Second.'])); expect(await screen.findByText('Saved')).toBeVisible();
    const d = stored(id); await content.saveBlocks(id, { version: d.version, blocks: [{ id: d.blocks[0]!.id, text: 'From another tab.', alt_text: null }] });
    await user.type(area, ' Third.'); await user.keyboard('{Meta>}s{/Meta}');
    expect(await screen.findByText(/changed somewhere else/)).toBeVisible();
    expect(area).toHaveValue('First. Second. Third.'); expect(text(id)).toEqual(['From another tab.']);
    await user.click(screen.getByRole('button', { name: 'Load the saved version' }));
    await waitFor(() => expect(area).toHaveValue('From another tab.'));
  });
  it('keeps what is typed while a save is on its way', async () => {
    const user = userEvent.setup(); const id = await start(['One.']); renderApp(`/signal/studio/${id}`);
    const area = await field('Text'); await user.type(area, ' Two.'); await user.keyboard('{Meta>}s{/Meta}'); await user.type(area, ' Three.');
    await user.keyboard('{Meta>}s{/Meta}'); await waitFor(() => expect(text(id)).toEqual(['One. Two. Three.'])); expect(area).toHaveValue('One. Two. Three.');
  });
  it('orders, splits and joins posts with the keyboard', async () => {
    const user = userEvent.setup(); const id = await start(['Alpha one.', 'Beta two.', 'Gamma three.']); renderApp(`/signal/studio/${id}`);
    const handle = await screen.findByRole('button', { name: /^Move post 3 of 3/ }); handle.focus(); await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(text(id)).toEqual(['Alpha one.', 'Gamma three.', 'Beta two.']));
    expect(screen.getByRole('button', { name: /^Move post 2 of 3/ })).toHaveFocus();
    const first = await field('Post 1'); put(first, 5); await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(text(id)).toEqual(['Alpha', 'one.', 'Gamma three.', 'Beta two.']));
    expect(await field('Post 2')).toHaveFocus(); await user.keyboard('{Backspace}');
    await waitFor(() => expect(text(id)).toEqual(['Alpha\n\none.', 'Gamma three.', 'Beta two.']));
    expect(stored(id).blocks[1]!.id).toBe(`${id}-b3`);
  });
});

describe('ready', () => {
  it('shows at once that a changed text must be checked again, and copies only the checked text', async () => {
    const user = userEvent.setup(); const copied: string[] = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t: string) => { copied.push(t); return Promise.resolve(); } } });
    renderApp('/signal/studio/drf-s2');
    const copy = await screen.findByRole('button', { name: 'Copy text' }); await waitFor(() => expect(copy).not.toHaveAttribute('aria-disabled', 'true'));
    await user.click(copy); expect(copied).toEqual(text('drf-s2'));
    const hash = stored('drf-s2').ready_sha256; await user.type(await field('Text'), ' Yes');
    expect(screen.getByText('Changed, so it must be checked again')).toBeVisible(); expect(copy).toHaveAttribute('aria-disabled', 'true');
    await user.click(copy); expect(copied).toHaveLength(1);
    await user.keyboard('{Meta>}s{/Meta}'); await waitFor(() => expect(stored('drf-s2').ready_sha256).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Mark as ready' })); await waitFor(() => expect(stored('drf-s2').status).toBe('ready'));
    expect(stored('drf-s2').ready_sha256).not.toBe(hash);
    await waitFor(() => expect(copy).not.toHaveAttribute('aria-disabled', 'true')); await user.click(copy); expect(copied[1]).toMatch(/explain\. Yes$/);
  });
  it('catches a number that the source does not contain', async () => {
    const user = userEvent.setup(); const id = await start(['12 cases got better.'], 'ide-1'); renderApp(`/signal/studio/${id}`);
    expect(await screen.findByRole('button', { name: 'It is true, confirm' })).toHaveAttribute('aria-disabled', 'true');
    await screen.findByRole('option', { name: 'Saved-output replay, 48 cases' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'How you know' }), 'Saved-output replay, 48 cases');
    expect(await screen.findByText(/not in the source/)).toHaveTextContent(/^12 is not/); expect(stored(id).claims[0]!.status).toBe('open');
    expect(screen.getByRole('button', { name: 'Mark as ready' })).toHaveAttribute('aria-disabled', 'true');
    const area = await field('Text'); await user.clear(area); await user.type(area, '9 cases got better.'); await user.keyboard('{Meta>}s{/Meta}');
    expect(await screen.findByText('Changed, so check it again')).toBeVisible();
    await waitFor(() => expect(screen.queryByText(/not in the source/)).toBeNull());
    await user.click(screen.getByRole('button', { name: 'It is true, confirm' })); await waitFor(() => expect(stored(id).claims[0]!.status).toBe('confirmed'));
    await user.click(screen.getByRole('button', { name: 'Mark as ready' })); await waitFor(() => expect(stored(id).status).toBe('ready'));
    await user.click(await screen.findByRole('button', { name: 'I posted it' }));
    const dialog = await screen.findByRole('dialog'); expect(dialog).toHaveTextContent('Atlas did not post anything');
    await user.type(within(dialog).getByRole('textbox', { name: 'Address of the post' }), 'https://x.com/example/status/77'); await user.click(within(dialog).getByRole('button', { name: 'Record it' }));
    await waitFor(() => expect(publications[0]).toMatchObject({ draft_id: id, post_id: '77', approved_sha256: stored(id).ready_sha256 }));
  });
});

describe('a save right after another change', () => {
  it('waits for the answer about the claim and then uses the new version', async () => {
    const user = userEvent.setup(); const id = await start(['I tested 40 files.'], 'ide-1');
    setTransport(async (req) => { const res = await fixtureTransport(req); if (req.method === 'PATCH' && req.path.startsWith('/content/claims/')) await new Promise((r) => setTimeout(r, 400)); return res; });
    try {
      renderApp(`/signal/studio/${id}`); await user.selectOptions(await screen.findByRole('combobox', { name: 'What it is' }), 'experience');
      await user.type(screen.getByRole('textbox', { name: 'Text' }), ' It took a day.'); await user.keyboard('{Control>}s{/Control}');
      await waitFor(() => expect(stored(id).blocks[0]!.text).toBe('I tested 40 files. It took a day.')); expect(screen.queryByText(/changed somewhere else/)).toBeNull(); expect(stored(id).claims[0]!.kind).toBe('experience');
    } finally { setTransport((req) => { sent.push(req); return fixtureTransport(req); }); }
  });
});

describe('what the rules cannot see', () => {
  it('shows the other sentences as not checked, and turning one into a claim takes ready away', async () => {
    const user = userEvent.setup(); const id = await start(['👍 The model guesses on long prompts.'], 'ide-1'); await content.ready(id, stored(id).version); renderApp(`/signal/studio/${id}`);
    const others = (await screen.findByRole('heading', { name: 'Not checked by Atlas' })).closest('section')!;
    expect(others).toHaveTextContent('Read these yourself'); expect(others).not.toHaveTextContent(/confirmed|verified/i); expect(stored(id).status).toBe('ready');
    await user.click(within(others).getByRole('button', { name: 'Make it a claim: 👍 The model guesses on long prompts.' }));
    await waitFor(() => expect(stored(id)).toMatchObject({ status: 'editing', ready_sha256: null, unlisted: [], claims: [{ kind: 'unsorted', status: 'open' }] }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Not checked by Atlas' })).toBeNull()); expect(screen.getByRole('button', { name: 'It is true, confirm' })).toHaveAttribute('aria-disabled', 'true');
  });
  it('does not copy a text that belongs to another approval', async () => {
    const id = await start(['A quiet sentence.'], 'ide-1'); await content.ready(id, stored(id).version);
    setTransport(async (req) => { const res = await fixtureTransport(req); return req.path.includes('/export') ? new Response(await res.text(), { headers: { 'X-Approved-SHA256': 'f'.repeat(64) } }) : res; });
    try {
      renderApp(`/signal/studio/${id}`); const copy = await screen.findByRole('button', { name: 'Copy text' }); await waitFor(() => expect(screen.getByText('Ready to copy')).toBeVisible());
      await userEvent.setup().hover(copy); expect(await screen.findByRole('tooltip')).toHaveTextContent('This is not the text you checked'); expect(copy).toHaveAttribute('aria-disabled', 'true');
    } finally { setTransport((req) => { sent.push(req); return fixtureTransport(req); }); }
  });
});

describe('ideas', () => {
  it('saves two choices about the same idea one after the other', async () => {
    const user = userEvent.setup(); renderApp('/signal/studio/drf-s3'); const idea = ideas.find((i) => i.id === 'ide-2')!;
    // The list answers late here, so only the saved idea itself can carry the new version.
    setTransport(async (req) => { if (req.method === 'GET' && req.path.startsWith('/content/idea') && idea.version > 1) await new Promise((r) => setTimeout(r, 1500)); return fixtureTransport(req); });
    try {
      const choice = await screen.findByRole('combobox', { name: 'May it be public?' }); await waitFor(() => expect(choice).toBeEnabled());
      await user.selectOptions(choice, 'May be public'); await waitFor(() => expect(choice).toBeEnabled());
      await user.click(screen.getByRole('button', { name: 'I may use it publicly' }));
      await waitFor(() => expect(idea).toMatchObject({ privacy: 'ok_to_publish', sources: [{ private: false }] })); expect(screen.queryByRole('alert')).toBeNull();
    } finally { setTransport((req) => { sent.push(req); return fixtureTransport(req); }); }
  });
  it('turns shared work into an idea that is not public yet', async () => {
    const user = userEvent.setup(); const { router } = renderApp('/signal/ideas');
    await user.click(await screen.findByRole('button', { name: 'Make it an idea' }));
    await waitFor(() => expect(ideas[0]!.sources[0]).toMatchObject({ artifact_id: 'art-c1', private: true })); expect(ideas[0]!.privacy).toBe('unsure');
    await waitFor(() => expect(router.state.location.pathname).toBe(`/signal/ideas/${ideas[0]!.id}`));
    await waitFor(() => expect(screen.queryByText('Shared with you')).toBeNull());
  });
  it('asks before it adds a similar idea', async () => {
    const user = userEvent.setup(); const before = ideas.length; renderApp('/signal/ideas?add=1'); const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: 'Idea' }), 'A test that could not fail!'); await user.click(within(dialog).getByRole('button', { name: 'Add idea' }));
    expect(await within(dialog).findByText(/almost the same title/)).toBeVisible(); expect(ideas).toHaveLength(before);
    await user.click(within(dialog).getByRole('button', { name: 'Add this one too' })); await waitFor(() => expect(ideas[0]!.duplicate_of).toBe('ide-4'));
  });
});

const row = (name: RegExp) => screen.findByRole('row', { name });
const url = (id: string) => publications.find((p) => p.id === id)!.url;
describe('calendar and numbers', () => {
  it('moves a plan with the keyboard and keeps the focus on it', async () => {
    const user = userEvent.setup(); renderApp('/signal/calendar'); const plan = await screen.findByRole('button', { name: /^Something about seeds/ }); const was = slots.find((s) => s.id === 'slt-4')!.date;
    plan.focus(); await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    await waitFor(() => expect(slots.find((s) => s.id === 'slt-4')!.date < was).toBe(true)); await waitFor(() => expect(screen.getByRole('button', { name: /^Something about seeds/ })).toHaveFocus());
    expect(screen.getByText(/Nothing will be posted/)).toBeVisible();
  });
  it('deletes a wrong record, says that the post stays, and opens the draft again', async () => {
    const user = userEvent.setup(); const id = await start(['A quiet sentence about records.'], 'ide-1'); await content.ready(id, stored(id).version); const sha = stored(id).ready_sha256;
    const p = await content.publish({ draft_id: id, platform: 'x', url: 'https://x.com/example/status/77001', published_on: '2026-12-30', text_changed: false }); expect(stored(id).status).toBe('published');
    renderApp('/signal/archive'); await user.click(await screen.findByRole('button', { name: /^Delete the record of .*…77001$/ })); const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('This does not delete the post on X'); expect(publications).toContainEqual(p);
    await user.click(within(dialog).getByRole('button', { name: 'Delete record' })); expect(await within(dialog).findByRole('status')).toHaveTextContent('Its draft is ready to copy again.');
    expect(publications.some((x) => x.id === p.id)).toBe(false); expect(stored(id)).toMatchObject({ status: 'ready', ready_sha256: sha });
    await user.click(within(dialog).getByRole('button', { name: 'Open the draft' })); expect(await screen.findByText('Ready to copy')).toBeVisible();
  });
  it('says that the draft must be checked when it is not ready after the record is gone', async () => {
    const user = userEvent.setup(); const id = await start(['A second quiet sentence.'], 'ide-1'); await content.ready(id, stored(id).version);
    const p = await content.publish({ draft_id: id, platform: 'linkedin', url: 'https://www.linkedin.com/posts/example-77002', published_on: '2026-12-30', text_changed: false }); publications.find((x) => x.id === p.id)!.approved_sha256 = 'older';
    renderApp('/signal/archive'); await user.click(await screen.findByRole('button', { name: /^Delete the record of .*77002$/ })); const dialog = await screen.findByRole('dialog'); expect(dialog).toHaveTextContent('This does not delete the post on LinkedIn');
    await user.click(within(dialog).getByRole('button', { name: 'Delete record' })); expect(await within(dialog).findByRole('status')).toHaveTextContent('must be checked before you copy it'); expect(stored(id).status).toBe('editing');
    await user.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!); await waitFor(() => expect(document.getElementById('main')).toHaveFocus());
  });
  it('deletes wrong numbers, and the earlier ones count again', async () => {
    const user = userEvent.setup(); const { publication_id } = snapshots[1]!; const old = snapshots[1]!; const title = publications.find((p) => p.id === publication_id)!.title;
    const saved = (await content.saveMetrics([{ publication_id, measured_on: new Intl.DateTimeFormat('sv-SE').format(new Date()), source: 'manual', impressions: 99, likes: 1, replies: 1, reposts: 1, clicks: 1 }])).items[0]!;
    renderApp('/signal/analytics'); expect(await row(new RegExp(`^${title}`))).toHaveTextContent('4 of 99'); await user.click(screen.getByRole('button', { name: new RegExp(`numbers of ${title}`) })); await user.click(await screen.findByRole('button', { name: 'Delete these numbers' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('This does not delete the post on X'); expect(snapshots).toContainEqual(saved); await user.click(screen.getByRole('button', { name: 'Delete numbers' }));
    await waitFor(async () => expect(await row(new RegExp(`^${title}`))).toHaveTextContent(`of ${old.impressions!.toLocaleString('en')}`)); expect(snapshots.some((s) => s.id === saved.id)).toBe(false);
  });
  it('shows an unknown number as unknown and a rate with its parts', async () => {
    renderApp('/signal/analytics');
    const gap = within(await row(/^I logged every prompt/)).getAllByRole('cell'); expect(gap.slice(-2).map((c) => c.textContent)).toEqual(['unknown', 'unknown']);
    expect(within(await row(/^How I read a confusion matrix/)).getAllByRole('cell').at(-1)).toHaveTextContent('4.9%152 of 3,120');
    expect(screen.getByText(/Too early to compare/)).toBeVisible();
  });
  it('saves nothing when numbers for that day exist, and lets the owner leave the row out', async () => {
    const user = userEvent.setup(); const before = snapshots.length; const old = snapshots[0]!;
    renderApp('/signal/analytics?import=1'); const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Rows/ }), { target: { value: `url,date,impressions,likes,replies,reposts,clicks\n${url('pub-1')},${old.measured_on},10,1,1,1,1\n${url('pub-9')},${old.measured_on},500,9,,1,2` } });
    await user.click(within(dialog).getByRole('button', { name: 'Read the rows' })); await user.click(await within(dialog).findByRole('button', { name: 'Save 2 rows' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Leave those rows out' })); expect(snapshots).toHaveLength(before);
    await user.click(within(dialog).getByRole('button', { name: 'Save 1 row' })); await waitFor(() => expect(snapshots).toHaveLength(before + 1)); expect(snapshots.at(-1)!.replies).toBeNull();
  });
});
describe('states', () => {
  it('starts a first day with one action', async () => {
    ideas.length = 0; renderApp('/signal/ideas'); expect(await screen.findByRole('heading', { name: 'Start with one thing you learned' })).toBeVisible();
  });
  it.each(['/signal/studio/drf-s1', '/signal/calendar', '/signal/voice'])('has no accessibility problems on %s', async (at) => {
    renderApp(at); await screen.findAllByRole('heading', { level: 1 }); await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull());
    const { violations } = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } }); expect(violations.map((v) => `${v.id}: ${v.nodes[0]!.target.join(' ')}`)).toEqual([]);
  });
});
