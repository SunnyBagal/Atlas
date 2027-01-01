export default async ({ api, page, b, dlg, t, go, box, combo, h, gone, save, shot, id, off, today, step, assert }) => {
  await step('empty screens invite a first step', async () => { for (const [p, x] of [['ideas', 'Start with one thing you learned'], ['studio', 'Nothing in progress'], ['archive', 'Nothing posted yet'], ['analytics', 'No posts yet'], ['calendar', 'Calendar'], ['voice', 'Voice']]) { await go(`/signal/${p}`); await h(x).waitFor(); } });
};
