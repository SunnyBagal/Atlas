// Empty database: every RADAR screen invites a first step. Part e also sets every chat profile to the mock model.
export default async ({ api, page, go, h, shot, step, assert }) => {
  await step('profiles are mock', async () => { for (const p of (await api('GET', '/model-profiles')).items) if (p.profile !== 'embedding') assert.equal(p.provider, 'mock'); });
  await step('empty screens invite a first step', async () => { for (const p of ['decisions', 'alternatives', 'feedback', 'changes', 'trials']) { await go(`/radar/${p}`); await h('Which product question is open?').waitFor(); await shot(`empty-${p}`); } });
};
