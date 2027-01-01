// Feedback: import, origins, groups, suggestions.
export default async ({ api, page, b, dlg, t, go, combo, h, shot, off, today, step, assert }) => {
  const fill = async (pairs, box = dlg()) => { for (const [name, text] of pairs) await box.getByRole('textbox', { name, exact: true }).fill(text); };
  const closed = () => page.getByRole('dialog').waitFor({ state: 'detached' });
  const tab = (name) => page.getByRole('link', { name, exact: true }).first().click();
  const q = 'Should I build a marker for changed facts?'; let d;
  const start = async (name) => { d = await api('POST', '/intel/decisions', { question: name, hypothesis: 'Marking saves half an hour a week.', workaround: 'Read both texts side by side', hours_ceiling: 20, objective: { personal: 50, learning: 20, market: 30 } }); await api('POST', '/intel/evidence', { decision_id: d.id, kind: 'usage', strength: 'observed', side: 'for', title: 'I missed two changed numbers in ten texts', excerpt: '', observed_on: today, private: true }); await go(`/radar/decisions/${d.id}`); await h(name).waitFor(); };
  await step('start', () => start('Feedback check'));
  await step('import: 4 records, 2 origins, masked', async () => {
    await tab('Feedback'); await b('Import feedback').click(); await page.getByRole('radio', { name: 'CSV' }).check();
    await fill([[/^Rows/, ['text,source,url,date,kind,author', ...['Forum', 'List', 'News'].map((s) => `A date was wrong.,${s},https://forum.example/t/5,2026-12-01,complaint,`), 'A name was wrong. Write to sam@example.com or +91 98765 43210,Interview,,2026-12-02,usage,Priya Sample', 'x,Forum,,31-12-2026,usage,'].join('\n')]]); await b('Show the list').click(); await t(/4 records read/).waitFor(); console.log('    ', await dlg().locator('form > p').first().innerText()); const text = await dlg().innerText(); assert.ok(!/sam@|98765|Priya/.test(text)); await shot('import');
    await fill([[/^Group/, 'people in the beta list'], ['People in it', '40']]); await b('Import 4 records').click(); await closed(); await h(/^4 records from 2 origins/).waitFor(); await shot('feedback'); assert.ok(!/sam@|98765|Priya/.test(JSON.stringify(await api('GET', `/intel/feedback?decision_id=${d.id}`))));
  });
  await step('merge origins, undo, split, undo', async () => {
    const boxes = page.getByRole('checkbox', { name: /^Choose/ }); await boxes.first().check(); await page.getByRole('checkbox', { name: /A name was wrong/ }).check(); await b('Same origin').click(); await fill([[/^Why/, 'The same person']]); await b('Count as one').click(); await closed(); await h(/^4 records from 1 origin/).waitFor(); await b('Undo the last origin change').click(); await h(/^4 records from 2 origins/).waitFor();
    await page.getByText('2 more records from the same origin').click(); await page.getByRole('checkbox', { name: /A date was wrong.*News/ }).check(); await b('Count separately').click(); await h(/^4 records from 3 origins/).waitFor(); await b('Undo the last origin change').click(); await h(/^4 records from 2 origins/).waitFor();
  });
  await step('groups: make, move, split, join, undo', async () => {
    await page.getByRole('checkbox', { name: /A date was wrong.*Forum/ }).check(); await b('New group').click(); await fill([['What they want to get done', 'Trust the dates'], ['What goes wrong', 'A date changes']]); await b('Save the group').click(); await closed(); const g = page.getByRole('region', { name: 'Trust the dates' }); await g.waitFor();
    await page.getByRole('checkbox', { name: /A name was wrong/ }).check(); await combo('Move to a group').selectOption({ label: 'Trust the dates' }); await g.getByText(/2 origins/).waitFor(); await t('Moved').waitFor(); await page.waitForTimeout(200);
    await page.getByRole('checkbox', { name: /A name was wrong/ }).check(); await b('Split from its group').click(); await fill([['Task of the new group', 'Trust the names']]); await b('Split', dlg()).click(); await closed(); await page.getByRole('region', { name: 'Trust the names' }).waitFor();
    await b('Join with another group: Trust the dates').click(); await b('Join', dlg()).click(); await closed(); await page.getByRole('region', { name: 'Trust the names' }).waitFor({ state: 'detached' }); await b('Undo the last group change').click(); await page.getByRole('region', { name: 'Trust the names' }).waitFor(); await shot('groups');
  });
  await step('suggest groups with the mock model', async () => { await b('Suggest groups').click(); await page.getByRole('region', { name: 'Suggestions' }).waitFor({ timeout: 20000 }); await shot('suggest-groups'); await b('Reject suggestion 1').click(); await page.getByRole('region', { name: 'Suggestions' }).waitFor({ state: 'detached' }); });

};
