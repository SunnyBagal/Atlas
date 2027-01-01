import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Annotation, Claim } from '@/api/research';
import { setTransport, type WireRequest } from '@/api/client';
import { pieces, selectedIn, toggleSentence } from '@/features/research/passage';
import { readObservations, toWrite } from '@/features/research/lab';
import { openPoint } from '@/features/research/review';
import { readNumber, readSpot, writeSpot } from '@/features/research/shared';
import * as core from '@/fixtures/core';
import { annotations, experiments, notes, papers, passages, reviews, sources } from '@/fixtures/research';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

const sent: WireRequest[] = [];
const jumps: string[] = [];
function remember(this: Element) { jumps.push(this.id); }
beforeAll(() => { setTransport((req) => { sent.push(req); return fixtureTransport(req); }); Element.prototype.scrollIntoView = remember; });
afterAll(() => setTransport(null));
beforeEach(() => { sent.length = 0; jumps.length = 0; localStorage.removeItem('atlas.prism.page'); });
const writes = (method: string, path: RegExp) => sent.filter((r) => r.method === method && path.test(r.path));
const body = (r: WireRequest | undefined) => JSON.parse(String(r?.body)) as Record<string, unknown>;
const call = async (method: string, path: string, data?: unknown) => { const r = await fixtureTransport({ method, path: `/research${path}`, headers: {}, body: data === undefined ? undefined : JSON.stringify(data) } as WireRequest); return { status: r.status, body: (r.status === 204 ? null : await r.json()) as Record<string, unknown> & { error?: { code: string } } }; };
const text = (id: string) => passages.find((p) => p.id === id)!.text;
const mark = (start: number, end: number): Annotation => ({ id: `a${start}`, version: 1, passage_id: 'p', paper_id: 'x', paper_title: '', version_id: 'v', page: 1, start, end, quote: '', note: '', colour: 'green', created_at: '' });

describe('positions in a passage', () => {
  it('cuts by code points, so a quote after an emoji is not moved', () => {
    const list = pieces('⚠️🎉 yes, no', [mark(4, 7)], { start: 6, end: 9 });
    expect(list.map((p) => [p.text, Boolean(p.mark), p.active])).toEqual([['⚠️🎉 ', false, false], ['ye', true, false], ['s', true, true], [', ', false, true], ['no', false, false]]);
  });
  it('reads a selection across highlights, and refuses one that leaves the passage', () => {
    document.body.innerHTML = '<p id="a">🎉 one <mark>two</mark> three</p><p id="b">other</p>';
    const box = document.getElementById('a')!; const s = getSelection()!;
    const pick = (from: Node, a: number, to: Node, b: number) => { const r = document.createRange(); r.setStart(from, a); r.setEnd(to, b); s.removeAllRanges(); s.addRange(r); };
    pick(box.childNodes[0]!, 2, box.childNodes[2]!, 4);
    expect(selectedIn(box, '🎉 one two three')).toEqual({ start: 2, end: 13 });
    pick(box.childNodes[0]!, 2, document.getElementById('b')!.firstChild!, 2);
    expect(selectedIn(box, '🎉 one two three')).toBeNull();
    document.body.innerHTML = '';
  });
  it('grows and shrinks a quote by sentences without a hole', () => {
    const all = [{ start: 0, end: 4 }, { start: 5, end: 9 }, { start: 10, end: 14 }];
    expect(toggleSentence(all, all[0]!, 2)).toEqual({ start: 0, end: 14 });
    expect(toggleSentence(all, { start: 0, end: 14 }, 0)).toEqual({ start: 5, end: 14 });
    expect(toggleSentence(all, { start: 0, end: 14 }, 2)).toEqual({ start: 0, end: 9 });
    expect(toggleSentence(all, all[1]!, 1)).toEqual(all[1]);
  });
  it('keeps unknown apart from zero, and an address apart from nonsense', () => {
    expect(['', '0', '1,5', 'x'].map(readNumber)).toEqual([null, 0, 1.5, undefined]);
    expect(readObservations('gap = 4.2 points\nloss = ?')).toEqual([{ name: 'gap', value: 4.2, unit: 'points' }, { name: 'loss', value: null, unit: null }]);
    expect(readObservations('it went well')).toBeNull();
    expect(readSpot(writeSpot({ passage_id: 'p', start: 1, end: 5, version_id: 'v' }))).toEqual({ passage: 'p', start: 1, end: 5, version: 'v' });
    expect([null, '', 'p~5~5~v', 'p~1~2'].map(readSpot)).toEqual([null, null, null, null]);
  });
});

describe('the fixtures are as strict as the contract', () => {
  it('refuses wrong identifiers, twins, scores without a reason and unknown fields', async () => {
    const title = 'A new paper';
    expect((await call('POST', '/papers', { title, doi: 'abc' })).status).toBe(422);
    expect((await call('POST', '/papers', { title, arxiv_id: '12' })).status).toBe(422);
    expect((await call('POST', '/papers', { title, colour: 1 })).status).toBe(422);
    expect((await call('POST', '/papers', { title, doi: '10.5555/ATLAS.101' })).body.error).toMatchObject({ code: 'duplicate', details: { id: 'pap-1' } });
    expect((await call('PUT', '/papers/pap-3/triage', { relevance: { score: 2, reason: '' } })).status).toBe(422);
    expect((await call('PUT', '/papers/pap-3/triage', { novelty: { score: 2, reason: 'New' }, checked: [] })).body).toMatchObject({ novelty: { score: null }, total: null });
  });
  it('refuses a write to a final review in every way, and code that was not approved', async () => {
    const r = reviews.find((x) => x.id === 'rev-2')!; const version = r.version;
    for (const answer of [await call('PATCH', '/reviews/rev-2', { version, question: 'x' }), await call('POST', '/claims', { review_id: 'rev-2', version, text: 'x', by: 'owner', kind: 'claim', stance: 'unclear', evidence: [] }), await call('DELETE', `/claims/clm-4?version=${version}`), await call('POST', '/papers/pap-2/suggest', { part: 'claims', review_id: 'rev-2' })]) expect(answer.body.error?.code).toBe('final');
    expect((await call('POST', '/experiments/exp-1/runs/sandbox', { code: 'print(1)', seed: 1, approved_sha256: 'a'.repeat(64) })).body.error?.code).toBe('not_approved');
    expect((await call('DELETE', '/papers/pap-2')).body.error?.code).toBe('in_use');
  });
});

describe('library', () => {
  it('filters, and says which paper is already there', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/prism/library');
    await user.click(await screen.findByRole('button', { name: /^Unread/ }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Paired tests for small evaluation sets' })).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Paper' }));
    const form = await screen.findByRole('dialog', { name: 'Add a paper' });
    await user.type(within(form).getByLabelText('Title'), 'Something');
    await user.type(within(form).getByLabelText('DOI'), '10.5555/atlas.101');
    await user.click(within(form).getByRole('button', { name: 'Add paper' }));
    expect(await within(form).findByRole('link', { name: 'Open that paper' })).toHaveAttribute('href', '/prism/library/pap-1');
    expect(within(form).queryByRole('button', { name: 'Add it anyway' })).toBeNull();
    expect(within(form).getByLabelText('Title')).toHaveValue('Something');
    await user.clear(within(form).getByLabelText('DOI'));
    await user.clear(within(form).getByLabelText('Title'));
    await user.type(within(form).getByLabelText('Title'), 'Prompt order does not matter');
    fireEvent.change(within(form).getByLabelText(/^Authors/), { target: { value: 'G. Fictional' } });
    await user.click(within(form).getByRole('button', { name: 'Add paper' }));
    await user.click(await within(form).findByRole('button', { name: 'Add it anyway' }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/library\/pap-/));
    expect(papers[0]).toMatchObject({ title: 'Prompt order does not matter', identifiers: 'unverified', year: null, kind: 'preprint' });
  });
});

describe('discover', () => {
  it('sends nothing until the source is on, and shows the new time and list when the search ends', async () => {
    const user = userEvent.setup();
    renderApp('/prism/discover');
    await screen.findByText('arXiv is switched off.');
    expect(screen.queryByLabelText('Search words')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Switch on arXiv' }));
    await user.type(await screen.findByLabelText('Search words'), 'paired test');
    await user.click(within(document.querySelector('main')!).getByRole('button', { name: 'Search' }));
    const results = await screen.findByRole('region', { name: 'Results' });
    await within(results).findByText('A paired test for prompt changes', {}, { timeout: 4000 });
    expect(body(writes('POST', /\/search$/)[0])).toEqual({ source: 'arxiv', query: 'paired test', max: 10 });
    expect(await screen.findByText(/arXiv last answered just now/)).toBeVisible();
    expect(screen.getByRole('button', { name: /paired test\s*4 results/ })).toBeVisible();
    expect(within(results).getByRole('link', { name: 'In your library' })).toHaveAttribute('href', '/prism/library/pap-2');
    expect(within(results).getByText(/Withdrawn by/)).toBeVisible();
    await user.click(within(results).getByRole('checkbox', { name: /A paired test for prompt changes/ }));
    await user.click(within(results).getByRole('button', { name: 'Add 1 to library' }));
    await waitFor(() => expect(within(results).getAllByRole('link', { name: 'In your library' })).toHaveLength(2));
    expect(papers[0]).toMatchObject({ arxiv_id: '9999.00101', identifiers: 'verified' });
  });
  it('says why a search failed', async () => {
    sources[0]!.enabled = true;
    const user = userEvent.setup();
    renderApp('/prism/discover');
    await user.type(await screen.findByLabelText('Search words'), 'fail please');
    await user.click(within(document.querySelector('main')!).getByRole('button', { name: 'Search' }));
    expect(await screen.findByText(/did not answer in time\.$/, { selector: '[role=alert]' }, { timeout: 4000 })).toBeVisible();
  });
});

describe('reader', () => {
  it('jumps from a claim to the quoted words, and shows what contradicts it', async () => {
    const user = userEvent.setup();
    const { container } = renderApp('/prism/library/pap-1');
    await user.click((await screen.findAllByRole('button', { name: 'Inspect evidence' }))[0]!);
    const side = screen.getByRole('complementary', { name: 'Review' });
    expect(await within(side).findByRole('heading', { name: 'Contradicts it' })).toBeVisible();
    await waitFor(() => expect(container.querySelector('mark[data-active]')).toHaveTextContent('Version B raised accuracy from 71.0% to 76.5% on the test split (n = 200).'));
    await waitFor(() => expect(jumps).toContain('pas-5'));
    await user.click(within(side).getByRole('link', { name: 'Open that paper' }));
    await waitFor(() => expect(container.querySelector('mark[data-active]')).toHaveTextContent('accuracy was 74.0% for both prompts (n = 200), so we could not confirm an improvement.'));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Paired tests for small evaluation sets');
  });
  it('shows text of a paper as text, never as HTML', async () => {
    passages.push({ id: 'pas-x', version_id: 'ver-pap-3', page: 1, section: null, position: 0, text: '<img src=x onerror="alert(1)"> **bold**', sha256: '' });
    const { container } = renderApp('/prism/library/pap-3?view=paper');
    expect(await screen.findByText('<img src=x onerror="alert(1)"> **bold**')).toBeVisible();
    expect(container.querySelector('.rs-text img, .rs-text strong')).toBeNull();
  });
  it('makes a claim from a quote without the mouse, and starts the review for it', async () => {
    const user = userEvent.setup();
    renderApp('/prism/library/pap-2?view=marks');
    await user.click(await screen.findByRole('button', { name: /^Quote from: We simulate/ }));
    const form = await screen.findByRole('dialog', { name: 'Quote, page 4, Method' });
    await user.click(within(form).getByRole('button', { name: /^The paired test finds/ }));
    await user.click(within(form).getByRole('button', { name: /^We simulate/ }));
    await user.selectOptions(within(form).getByLabelText(/^Use it as/), 'claim');
    expect(within(form).getByText('This starts a review of the paper')).toBeVisible();
    await user.type(within(form).getByLabelText(/^Claim/), 'It needs 180 cases');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const made = reviews[0]!;
    expect(made).toMatchObject({ paper_id: 'pap-2', status: 'draft' });
    const e = made.claims[0]!.evidence[0]!;
    expect([...text('pas-8')].slice(e.start, e.end).join('')).toBe('The paired test finds the difference with 180 cases, the unpaired one needs 620.');
    expect(await screen.findByText('It needs 180 cases')).toBeVisible();
  });
  it('adds a contradicting quote of another paper to a claim', async () => {
    const user = userEvent.setup();
    renderApp('/prism/library/pap-2');
    await user.click(await screen.findByRole('button', { name: /^Quote from: With fewer/ }));
    const form = await screen.findByRole('dialog', { name: /^Quote, page 6/ });
    await within(form).findByRole('option', { name: 'For the claim: Accuracy on date questions fell by 15 points' });
    await user.selectOptions(within(form).getByLabelText(/^Use it as/), 'c:clm-2');
    await user.selectOptions(within(form).getByLabelText('The quote'), 'contradicts');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(reviews.find((r) => r.id === 'rev-1')!.claims[1]!.evidence).toHaveLength(2));
    expect(reviews.find((r) => r.id === 'rev-1')!.claims[1]!.evidence[1]).toMatchObject({ passage_id: 'pas-9', start: 0, relation: 'contradicts' });
  });
  it('blocks the final state, keeps a field when only a claim changed, and reports a real conflict', async () => {
    const user = userEvent.setup();
    const r = reviews.find((x) => x.id === 'rev-1')!;
    renderApp('/prism/library/pap-1');
    expect(await screen.findByRole('button', { name: 'Make final' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('button', { name: 'Edit background' }));
    await user.type(screen.getByLabelText('Background'), 'Mine');
    await user.click(screen.getByRole('button', { name: 'Delete claim: Sorting cases by topic is common' }));
    await user.click(await screen.findByRole('button', { name: 'Delete claim' }));
    await waitFor(() => expect(r.claims).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(r.background).toBe('Mine'));
    await user.click(await screen.findByRole('button', { name: 'Edit critique' }).catch(() => screen.getByRole('button', { name: 'Edit my critique' })));
    await user.type(screen.getByLabelText('My critique'), ' More');
    r.critique = 'Changed elsewhere'; r.version++;
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/changed somewhere else/)).toBeVisible();
    expect((screen.getByLabelText('My critique') as HTMLTextAreaElement).value).toMatch(/ More$/);
    expect(r.critique).toBe('Changed elsewhere');
    // The page has read the new version by now. Saving again must not overwrite it.
    await waitFor(() => expect(sent.filter((x) => x.method === 'GET' && x.path.includes('/reviews?')).length).toBeGreaterThan(3));
    await new Promise((done) => setTimeout(done, 200));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes('PATCH', /reviews\/rev-1$/)).toHaveLength(3));
    await new Promise((done) => setTimeout(done, 200));
    expect(r.critique).toBe('Changed elsewhere');
  });
  it('accepts a suggestion into the draft and says how many were left out', async () => {
    const user = userEvent.setup();
    renderApp('/prism/library/pap-1');
    await user.click(await screen.findByRole('button', { name: 'Suggest claims' }));
    const list = await screen.findByRole('region', { name: 'Suggestions' }, { timeout: 4000 });
    expect(screen.getByText(/1 suggestion was left out/)).toBeVisible();
    expect(within(list).getByText(/mock model/)).toBeVisible();
    const before = reviews.find((r) => r.id === 'rev-1')!.claims.length;
    await user.click(within(list).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(reviews.find((r) => r.id === 'rev-1')!.claims).toHaveLength(before + 1));
  });
  it('reads a PDF, shows its text when it is ready, and explains one without text', async () => {
    const user = userEvent.setup();
    renderApp('/prism/library/pap-5?view=text');
    expect(await screen.findByRole('alert')).toHaveTextContent('The PDF holds no readable text.');
    await user.click(screen.getAllByRole('button', { name: 'Add PDF' })[0]!);
    const form = await screen.findByRole('dialog', { name: 'Add PDF' });
    await user.upload(within(form).getByLabelText(/^PDF/), new File(['%PDF-1.4\nFirst page text\nSecond page text'], 'paper.pdf', { type: 'application/pdf' }));
    await user.click(within(form).getByRole('button', { name: 'Add PDF' }));
    expect(await screen.findByText(/^Reading the PDF\. /)).toBeVisible();
    expect(await screen.findByText('Second page text', {}, { timeout: 5000 })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Page 2' })).toBeEnabled();
  });
  it('remembers the light page without touching the rest of Atlas', async () => {
    const user = userEvent.setup();
    const { container } = renderApp('/prism/library/pap-1');
    await user.click(await screen.findByRole('button', { name: 'Light page' }));
    expect(container.querySelector('.rs-sheet')).toHaveAttribute('data-theme', 'light');
    expect(container.querySelectorAll('[data-theme]')).toHaveLength(1);
    expect(localStorage.getItem('atlas.prism.page')).toBe('light');
  });
  it('shares a final review only after an approval that shows the quotes', async () => {
    const user = userEvent.setup();
    renderApp('/prism/library/pap-2?review=rev-2');
    await user.click(await screen.findByRole('button', { name: 'Share' }));
    await user.click(await screen.findByRole('button', { name: 'Ask for approval' }));
    expect(await screen.findByRole('link', { name: 'Review the request' })).toHaveAttribute('href', expect.stringMatching(/^\/approvals\?id=.+/));
    expect(body(writes('POST', /rev-2\/share$/)[0])).toEqual({ to: 'radar', note: '' });
    const made = core.artifacts[0]!;
    expect(core.contents[made.id]).toContain('"The paired test finds the difference with 180 cases, the unpaired one needs 620."');
    for (const a of annotations.filter((x) => x.note)) expect(core.contents[made.id]).not.toContain(a.note);
  });
});

const upload = async (user: ReturnType<typeof userEvent.setup>, content: string) => {
  await user.click((await screen.findAllByRole('button', { name: 'Add PDF' }))[0]!);
  const form = await screen.findByRole('dialog', { name: 'Add PDF' });
  await user.upload(within(form).getByLabelText(/^PDF/), new File([content], 'paper.pdf', { type: 'application/pdf' }));
  await user.click(within(form).getByRole('button', { name: 'Add PDF' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
};
const answer = async (...args: Parameters<typeof call>) => (await call(...args)).body as unknown as { id: string; version: number; items: { id: string; text: string }[]; claims: { missing_numbers: string[] }[] };
describe('what the live API does differently from a guess', () => {
  it('tells why a PDF failed although there is an abstract, also later, and that a file is already stored', async () => {
    const user = userEvent.setup();
    const first = renderApp('/prism/library/pap-3');
    await upload(user, '%PDF-1.4\n/Encrypt');
    expect(await screen.findByText(/The PDF is encrypted/, {}, { timeout: 4000 })).toBeVisible();
    first.unmount();
    renderApp('/prism/library/pap-3');
    expect(await screen.findByText(/The newest PDF could not be read\. The PDF is encrypted.* You see Abstract instead\./)).toBeVisible();
    expect(await screen.findByText(/^Accuracy rises with more context/, { selector: '.rs-passage .rs-words' })).toBeVisible();
    await upload(user, '%PDF-1.4\nReadable words');
    expect(await screen.findByText('Readable words', {}, { timeout: 4000 })).toBeVisible();
    await upload(user, '%PDF-1.4\nReadable words');
    expect(await screen.findByText('This PDF is already stored and read')).toBeVisible();
  });
  it('shows a passage that was added by hand, which the API puts in a version of its own', async () => {
    const user = userEvent.setup();
    renderApp('/prism/library/pap-1');
    await user.click(await screen.findByRole('button', { name: 'Add a passage by hand' }));
    const form = await screen.findByRole('dialog', { name: 'Add a passage' });
    await user.type(within(form).getByLabelText(/^Text/), 'Typed from the appendix');
    await user.click(within(form).getByRole('button', { name: 'Add passage' }));
    expect(await screen.findByText('Typed from the appendix')).toBeVisible();
  });
  it('saves an edit anyway when the title looks like another paper', async () => {
    const user = userEvent.setup();
    const made = await call('POST', '/papers', { title: 'Something else', authors: ['G. Fictional'] });
    renderApp(`/prism/library/${(made.body as unknown as { id: string }).id}?view=paper`);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Edit paper' });
    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: 'Prompt order does not matter' } });
    await user.click(within(form).getByRole('button', { name: 'Save paper' }));
    await user.click(await within(form).findByRole('button', { name: 'Save it anyway' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Prompt order does not matter' })).toBeVisible();
  });
  it('says what keeps a paper', async () => {
    const user = userEvent.setup();
    renderApp('/prism/library/pap-2?view=paper');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete paper' }));
    expect(await screen.findByText(/still in use: 1 final review, \d+ saved quotes, 1 experiment\./)).toBeVisible();
  });
  it('does not take "Table 2" or "[12]" in a quote as proof of a number', async () => {
    const paper = await answer('POST', '/papers', { title: 'References are not numbers', authors: ['G. Fictional'], abstract: 'Table 2 shows the gain [12]. Accuracy rose to 70%.' });
    let review = await answer('POST', `/papers/${paper.id}/reviews`, {});
    const quote = (await answer('GET', `/papers/${paper.id}/passages`)).items[0]!;
    for (const text of ['The gain was 2 points', 'The gain was 12 points', 'Accuracy rose to 70%']) review = await answer('POST', '/claims', { review_id: review.id, version: review.version, text, by: 'authors', kind: 'claim', stance: 'supported', evidence: [{ passage_id: quote.id, start: 0, end: quote.text.length, relation: 'supports' }] });
    expect(review.claims.map((c) => c.missing_numbers)).toEqual([['2'], ['12'], []]);
  });
  it('shares only a locked plan, and names open points by their words', async () => {
    renderApp('/prism/lab/exp-2');
    await screen.findByRole('button', { name: 'Edit plan' });
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    expect(toWrite('Add falsified by.')).toBe('Fill in "Wrong if".');
    const claims = [{ text: 'A' }, { text: 'It rose to 75%', missing_numbers: ['75%'] }] as Claim[];
    expect(openPoint('Claim 2 has numbers missing from its evidence.', { claims, results: [] })).toBe('"It rose to 75%" has numbers missing from its evidence: 75%.');
    expect(openPoint('Write a review before marking it final.', { claims, results: [] })).toBe('Write a review before marking it final.');
  });
  it('does not start a second review while the list of reviews is still loading', async () => {
    const user = userEvent.setup();
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    setTransport(async (req) => { sent.push(req); if (/reviews\?status=draft/.test(req.path)) await gate; return fixtureTransport(req); });
    try {
      renderApp('/prism/library/pap-1');
      await user.click((await screen.findAllByRole('button', { name: /^Quote from/ }))[0]!);
      const form = await screen.findByRole('dialog');
      await user.selectOptions(within(form).getByLabelText(/^Use it as/), 'claim');
      await user.type(within(form).getByLabelText(/^Claim/), 'A new claim');
      const save = within(form).getByRole('button', { name: 'Save' });
      expect(save).toHaveAttribute('aria-disabled', 'true');
      await user.click(save);
      release();
      await waitFor(() => expect(save).not.toHaveAttribute('aria-disabled', 'true'));
      await user.click(save);
      await waitFor(() => expect(writes('POST', /\/claims$/)).toHaveLength(1));
      expect(writes('POST', /\/papers\/pap-1\/reviews$/)).toHaveLength(0);
    } finally { release(); setTransport((req) => { sent.push(req); return fixtureTransport(req); }); }
  });
});
describe('compare', () => {
  it('shows values with their conditions, and never ranks what is not comparable', async () => {
    renderApp('/prism/compare?reviews=rev-1,rev-2');
    const row = await screen.findByRole('row', { name: /^Accuracy/ });
    expect(row).toHaveTextContent('Not comparable');
    expect(row).toHaveTextContent('Unknown dataset.');
    expect(row).toHaveTextContent('data set unknown, test split, n = 200');
    expect(screen.queryByText(/best|winner/i)).toBeNull();
  });
});

describe('lab', () => {
  it('runs exactly the code that was shown, and leaves the outcome to the owner', async () => {
    const user = userEvent.setup();
    renderApp('/prism/lab/exp-1');
    await user.click(await screen.findByRole('button', { name: 'Run code in the sandbox' }));
    const form = await screen.findByRole('dialog');
    const code = 'print("é observations")\n';
    fireEvent.change(within(form).getByLabelText(/^Python code/), { target: { value: code } });
    expect(within(form).queryByRole('button', { name: /^Approve/ })).toBeNull();
    await user.click(within(form).getByRole('button', { name: 'Read before running' }));
    expect(within(form).getByRole('region', { name: 'Code to approve' }).textContent).toBe(code);
    await waitFor(() => expect(within(form).getByRole('button', { name: /^Approve/ })).not.toHaveAttribute('aria-disabled', 'true'));
    await user.click(within(form).getByRole('button', { name: /^Approve/ }));
    await waitFor(() => expect(writes('POST', /sandbox$/)).toHaveLength(1));
    expect(body(writes('POST', /sandbox$/)[0])).toMatchObject({ code, seed: 1 });
    await user.click(await screen.findByRole('button', { name: 'Decide the outcome' }, { timeout: 5000 }));
    expect(experiments[0]!.runs.at(-1)).toMatchObject({ outcome: null, code, observations: [{ name: 'gap', value: 3.1 }] });
    await user.selectOptions(await screen.findByLabelText(/^Outcome/, { selector: 'select' }), 'inconclusive');
    await user.click(screen.getByRole('button', { name: 'Save outcome' }));
    await waitFor(() => expect(experiments[0]!.runs.at(-1)!.outcome).toBe('inconclusive'));
  });
  it('shows "not run" before the plan is locked, and what is missing', async () => {
    renderApp('/prism/lab/exp-2');
    expect(await screen.findByText(/^Not run\./)).toBeVisible();
    expect(screen.getByText('Fill in "Metric".')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Lock plan' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('button', { name: 'Record a run' })).toBeNull();
  });
  it('records a run that did not take place without measurements', async () => {
    const user = userEvent.setup();
    renderApp('/prism/lab/exp-1');
    await user.click(await screen.findByRole('button', { name: 'Record a run' }));
    const form = await screen.findByRole('dialog', { name: 'Record a run' });
    await user.type(within(form).getByLabelText(/^Measurements/), 'gap = 9');
    await user.selectOptions(within(form).getByLabelText('Outcome'), 'not_run');
    await user.type(within(form).getByLabelText('Why it did not take place'), 'No time');
    await user.click(within(form).getByRole('button', { name: 'Record run' }));
    await waitFor(() => expect(writes('POST', /exp-1\/runs$/)).toHaveLength(1));
    expect(body(writes('POST', /exp-1\/runs$/)[0])).toMatchObject({ outcome: 'not_run', observations: [], started_at: null, note: 'No time' });
  });
});

it('opens the comparison with two reviews, and names the gap that keeps a number apart', async () => {
  renderApp('/prism/compare');
  expect(await screen.findByRole('region', { name: 'Comparison' })).toHaveTextContent('Paired tests for small evaluation sets');
  const next = screen.getByRole('region', { name: 'Next' });
  expect(next).toHaveTextContent(/cannot be compared yet.*does not say the data set/);
  expect(within(next).getByRole('link', { name: 'Open this review' })).toHaveAttribute('href', expect.stringContaining('review=rev-2'));
});
it('counts only clear results of planned seeds', async () => {
  renderApp('/prism/lab/exp-1');
  expect(await screen.findByText('1 of 3 planned seeds has a clear result.')).toBeInTheDocument();
});
it('keeps notes, and finds them', async () => {
  const user = userEvent.setup();
  renderApp('/prism/notes?form=new');
  const form = await screen.findByRole('dialog', { name: 'New note' });
  await user.type(within(form).getByLabelText('Title'), 'Ideas');
  await user.click(within(form).getByRole('button', { name: 'Save note' }));
  await waitFor(() => expect(notes[0]!.title).toBe('Ideas'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await user.type(await screen.findByLabelText('Search notes'), 'dates');
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Ideas' })).toBeNull());
  expect(screen.getByRole('heading', { name: 'What to test next' })).toBeVisible();
});
it.each(['/prism/discover', '/prism/library', '/prism/library/pap-1', '/prism/library/pap-1?view=paper', '/prism/compare?reviews=rev-1,rev-2', '/prism/lab/exp-1', '/prism/notes?show=highlights'])('has no accessibility fault on %s', async (path) => {
  const { container } = renderApp(path);
  await screen.findAllByRole('heading', { level: 1 });
  await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull());
  const { violations } = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
});
// Last, because it empties the library.
it('adds the first paper in one step, and a refused PDF does not add it twice', async () => {
  for (const list of [papers, reviews, notes, annotations]) list.length = 0;
  const user = userEvent.setup();
  const { container, router } = renderApp('/prism/discover');
  expect(await screen.findByRole('heading', { level: 1, name: 'Read a paper, and keep what it really says' })).toBeInTheDocument();
  expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations.map((v) => v.id)).toEqual([]);
  // The example is a picture of what comes. It sends nothing.
  await user.click(screen.getByRole('button', { name: /Nobody knows yet if it lasts/ }));
  expect(container.querySelector('mark')).toHaveTextContent('We did not measure whether');
  sent.length = 0;
  await user.upload(screen.getByLabelText('PDF'), new File([''], 'walks_at-work.pdf', { type: 'application/pdf' }));
  expect(screen.getByLabelText('Title of a paper that you want to read')).toHaveValue('walks at work');
  await user.click(screen.getByRole('button', { name: 'Add and read it' }));
  expect(await screen.findByText(/non-empty PDF/)).toBeInTheDocument();
  await user.upload(screen.getByLabelText('PDF'), new File(['%PDF-1.4\nPeople who walked found more.'], 'again.pdf', { type: 'application/pdf' }));
  await user.click(screen.getByRole('button', { name: 'Add and read it' }));
  await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/prism\/library\/.+/));
  expect(sent.filter((r) => r.method === 'POST' && r.path.endsWith('/papers'))).toHaveLength(1);
});
