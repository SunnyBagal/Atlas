// Synthetic learning data. Skill names follow curriculum/skills.yaml; every result here is invented.
import type * as T from '@/api/types';
import { ago, ahead, DAY, fakeHash, scenario } from './util';

type Row = [slug: string, title: string, needs: string[], state?: T.SkillState, confidence?: number, attempts?: number, last?: number];
const torch: Row[] = [
  ['shapes-broadcasting', 'Shapes and broadcasting', [], 'retained', 4, 6, 2 * DAY],
  ['dtype-device', 'Dtypes and devices', ['shapes-broadcasting'], 'independent', 3, 3, 4 * DAY],
  ['autograd-mechanics', 'Autograd mechanics', ['shapes-broadcasting', 'dtype-device'], 'assisted', 2, 4, DAY],
  ['training-loop', 'Training and evaluation loops', ['autograd-mechanics']],
  ['indexing-views', 'Indexing, views and memory layout', ['shapes-broadcasting']],
  ['modules-state', 'Modules, parameters and buffers', ['training-loop']],
  ['losses-logits', 'Losses and logits', ['training-loop']],
  ['optimizers-schedules', 'Optimizers and schedules', ['training-loop']],
  ['datasets-dataloaders', 'Datasets and dataloaders', ['dtype-device', 'training-loop']],
  ['debugging-training', 'Debugging training runs', ['losses-logits', 'optimizers-schedules']],
  ['reproducibility', 'Reproducibility and checkpoints', ['modules-state', 'optimizers-schedules', 'datasets-dataloaders']],
  ['profiling', 'CPU and GPU profiling', ['datasets-dataloaders']],
  ['mixed-precision', 'Mixed precision', ['dtype-device', 'losses-logits']],
  ['model-implementation', 'Implementing a model from a paper', ['indexing-views', 'modules-state', 'losses-logits', 'debugging-training']],
];
const evals: Row[] = [
  ['task-spec-denominators', 'Task specification and denominators', [], 'independent', 3, 2, 6 * DAY],
  ['paired-comparison', 'Paired comparison of two systems', ['task-spec-denominators'], 'assisted', 2, 2, 3 * DAY],
  ['split-leakage', 'Split leakage and grouped data', ['task-spec-denominators']],
  ['judge-calibration', 'Judge calibration and agreement', ['task-spec-denominators']],
  ['datasets-ground-truth', 'Datasets and ground truth', ['task-spec-denominators', 'split-leakage']],
  ['annotation', 'Annotation and adjudication', ['datasets-ground-truth', 'judge-calibration']],
  ['deterministic-metrics', 'Deterministic metrics', ['task-spec-denominators']],
  ['uncertainty', 'Uncertainty and sample size', ['paired-comparison']],
  ['judge-bias', 'Judge bias and pairwise preference', ['judge-calibration', 'paired-comparison']],
  ['robust-outputs', 'Structured and robust outputs', ['deterministic-metrics']],
  ['rag-groundedness', 'Retrieval and groundedness', ['deterministic-metrics', 'judge-calibration']],
  ['regression-gates', 'Regression suites and release gates', ['paired-comparison']],
];
const lessonsBySkill: Record<string, string[]> = {
  'shapes-broadcasting': ['lesson-broadcasting'], 'autograd-mechanics': ['lesson-autograd'], 'paired-comparison': ['lesson-paired'],
};
const blurbs: Record<string, string> = {
  'shapes-broadcasting': 'Predict the result shape of any elementwise operation, and spot the silent expansions that hide bugs.',
  'autograd-mechanics': 'Know what the graph records, why gradients accumulate, and what detaching changes.',
  'paired-comparison': 'Compare two systems on the same cases, so that the difference is about the systems.',
};
const toSkill = (track: string) => ([slug, title, , state = 'not_assessed', confidence, attempts = 0, last]: Row, index: number): T.Skill => ({
  id: slug, slug, track, title, description: blurbs[slug] ?? `Placeholder description for ${title.toLowerCase()}.`, state,
  confidence: confidence ?? null, attempts, last_attempt_at: last === undefined ? null : ago(last),
  next_review_at: state === 'not_assessed' ? null : ahead(state === 'retained' ? 9 * DAY : DAY), lesson_ids: lessonsBySkill[slug] ?? [], position: index + 1,
});
export const graph: T.SkillGraph = {
  tracks: [{ slug: 'pytorch', title: 'PyTorch' }, { slug: 'evals', title: 'LLM evaluation' }],
  skills: [...torch.map(toSkill('pytorch')), ...evals.map(toSkill('evals'))],
  edges: [...torch, ...evals].flatMap(([slug, , needs]) => needs.map((from) => ({ from, to: slug }))),
};

const item = (position: number, skill_id: string, status: T.RoadmapItem['status'], reason: string, locked = false): T.RoadmapItem =>
  ({ id: `road-${skill_id}`, skill_id, position, status, reason, locked });
export const roadmap: T.Roadmap = {
  version: 3,
  items: [
    item(1, 'autograd-mechanics', 'next', 'Your last pass used two hints. One unaided pass moves this to independent.'),
    item(2, 'paired-comparison', 'in_progress', 'Section 3 of 5 is done.'),
    item(3, 'training-loop', 'later', 'Needs autograd mechanics first.'),
    item(4, 'split-leakage', 'later', 'Follows task specification, which you passed unaided.'),
    item(5, 'dtype-device', 'done', 'Passed unaided.'),
    item(6, 'shapes-broadcasting', 'done', 'Still correct after nine days.', true),
  ],
};

export const diagnostic: T.DiagnosticQuestion[] = [
  { id: 'dq1', skill_id: 'shapes-broadcasting', kind: 'choice', prompt_md: 'What is the shape of `a + b` when `a` is `(3, 1)` and `b` is `(1, 4)`?', options: [{ id: 'a', text: '(3, 4)' }, { id: 'b', text: '(4, 3)' }, { id: 'c', text: 'It raises an error' }] },
  { id: 'dq2', skill_id: 'autograd-mechanics', kind: 'choice', prompt_md: 'You call `loss.backward()` twice in a row on two batches without `zero_grad()`. What does `w.grad` hold?', options: [{ id: 'a', text: 'The gradient of the second batch' }, { id: 'b', text: 'The sum of both gradients' }, { id: 'c', text: 'The mean of both gradients' }] },
  { id: 'dq3', skill_id: 'task-spec-denominators', kind: 'choice', prompt_md: 'A system is given 50 cases. 5 time out and 36 of the rest are correct. What is the end-to-end pass rate?', options: [{ id: 'a', text: '36 / 45 = 80%' }, { id: 'b', text: '36 / 50 = 72%' }, { id: 'c', text: '41 / 50 = 82%' }] },
  { id: 'dq4', skill_id: 'split-leakage', kind: 'text', prompt_md: 'Two questions in your holdout were written from the same document as ten questions in your development set. Why does that matter?', options: null },
];
export const diagnosticKey: Record<string, [string | null, string]> = {
  dq1: ['a', 'Each size-1 dimension expands to match the other tensor, giving `(3, 4)`.'],
  dq2: ['b', 'Gradients accumulate into `.grad` until you clear them.'],
  dq3: ['b', 'Every assigned case stays in the denominator, so a timeout counts as a case without a pass.'],
  dq4: [null, 'Written answers are not graded automatically. Compare yours: related cases share information, so the holdout score can rise without better generalisation.'],
};

export const lessons: T.Lesson[] = [
  {
    id: 'lesson-broadcasting', slug: 'broadcasting', skill_id: 'shapes-broadcasting', title: 'Broadcasting without surprises', est_minutes: 20,
    objective: 'Given two shapes, say what the result shape is, or why there is none, before you run the code.',
    progress: { completed_sections: ['b1', 'b2'] }, exercise_ids: ['ex-center'],
    sections: [
      { id: 'b1', kind: 'intuition', title: 'Why shapes stretch', code: null, options: null, body_md: 'Subtracting a row of means from a matrix is a small idea that needs a loop in most languages. PyTorch lets the smaller tensor **stretch** to the larger one without copying any memory.\n\nThe convenience has a cost: when the stretch is not the one you meant, nothing fails. You get a tensor of a plausible shape with wrong numbers in it.' },
      { id: 'b2', kind: 'concept', title: 'The rule', code: null, options: null, body_md: 'Line the two shapes up **from the right**. In each position the sizes must be equal, or one of them must be 1, or one must be missing.\n\n| | dim 0 | dim 1 |\n|---|---|---|\n| `x` | 32 | 10 |\n| `x.mean(0)` | | 10 |\n| result | 32 | 10 |\n\nFormally, for aligned sizes $m_i$ and $n_i$ the result has size $\\max(m_i, n_i)$ when $m_i = n_i$ or $\\min(m_i, n_i) = 1$. Otherwise the operation is an error.' },
      { id: 'b3', kind: 'example', title: 'A bug that runs', options: null, body_md: 'Here the prediction is a column and the target is a flat vector. The loss is computed over a 32 by 32 matrix of differences, and training still appears to make progress.', code: 'import torch\n\npred = torch.randn(32, 1)\ntarget = torch.randn(32)\n\ndiff = pred - target\nprint(diff.shape)            # torch.Size([32, 32])\n\nfixed = pred.squeeze(-1) - target\nprint(fixed.shape)           # torch.Size([32])' },
      { id: 'b4', kind: 'prediction', title: 'Predict the shape', code: 'x = torch.zeros(8, 1, 6)\ny = torch.zeros(7, 1)\n(x + y).shape', body_md: 'Work it out from the right before you choose.', options: [{ id: 'a', text: '(8, 7, 6)' }, { id: 'b', text: '(8, 1, 6)' }, { id: 'c', text: '(8, 7, 1)' }, { id: 'd', text: 'It raises an error' }] },
      { id: 'b5', kind: 'practice', title: 'Centre the columns', code: null, options: null, body_md: 'Write a function that removes the mean of each feature. The hidden tests include a batch where the number of rows equals the number of columns, which is where the common mistake stops raising an error.' },
      { id: 'b6', kind: 'recap', title: 'What to keep', code: null, options: null, body_md: '- Align from the right.\n- Size 1 stretches; a missing dimension counts as 1.\n- `keepdim=True` keeps your intent visible in the shape.\n- Assert the shape of a loss input. It is the cheapest test you can write.' },
    ],
  },
  {
    id: 'lesson-autograd', slug: 'autograd', skill_id: 'autograd-mechanics', title: 'What autograd remembers', est_minutes: 25,
    objective: 'Explain when gradients accumulate, and use detach and no_grad for the right reasons.', progress: { completed_sections: [] }, exercise_ids: ['ex-gd'],
    sections: [
      { id: 'a1', kind: 'intuition', title: 'A recording, not a formula', code: null, options: null, body_md: 'While you compute, PyTorch records each operation that touches a tensor with `requires_grad=True`. Calling `backward()` plays the recording in reverse.' },
      { id: 'a2', kind: 'example', title: 'Gradients add up', options: null, body_md: 'Two backward passes write into the same place.', code: 'w = torch.tensor(2.0, requires_grad=True)\n(w * 3).backward()\n(w * 5).backward()\nprint(w.grad)   # tensor(8.)' },
      { id: 'a3', kind: 'prediction', title: 'After detach', body_md: 'What is `w.grad`?', code: 'w = torch.tensor(3.0, requires_grad=True)\ny = w * 2\nz = y.detach() * w\nz.backward()', options: [{ id: 'a', text: '6' }, { id: 'b', text: '12' }, { id: 'c', text: 'None' }] },
      { id: 'a4', kind: 'practice', title: 'One step of gradient descent', code: null, options: null, body_md: 'Implement the update yourself, without `torch.optim`.' },
    ],
  },
  {
    id: 'lesson-paired', slug: 'paired', skill_id: 'paired-comparison', title: 'Same cases, two systems', est_minutes: 18,
    objective: 'Read a paired result, and say which cases carry the difference.', progress: { completed_sections: ['p1', 'p2', 'p3'] }, exercise_ids: ['ex-explain-paired'],
    sections: [
      { id: 'p1', kind: 'intuition', title: 'Two averages hide the story', code: null, options: null, body_md: 'If A passes 30 of 50 and B passes 31 of 50, B may have fixed one case, or fixed eleven and broken ten.' },
      { id: 'p2', kind: 'concept', title: 'The five outcomes', code: null, options: null, body_md: 'Each case is **improved**, **regressed**, **both passed**, **both failed** or **unmatched**. Only the first two move the paired difference:\n\n$$\\Delta = 100 \\cdot \\frac{\\text{improved} - \\text{regressed}}{\\text{matched}}$$' },
      { id: 'p3', kind: 'example', title: 'A tie that is not a tie', code: null, options: null, body_md: 'One improvement and one regression give a difference of zero. If the regression is the case you cannot afford, zero is the wrong thing to read.' },
      { id: 'p4', kind: 'prediction', title: 'Count the change', code: null, body_md: '40 matched cases, 6 improved, 4 regressed. What is the paired difference?', options: [{ id: 'a', text: '+5 points' }, { id: 'b', text: '+15 points' }, { id: 'c', text: '+2 points' }] },
      { id: 'p5', kind: 'recap', title: 'What to keep', code: null, options: null, body_md: '- Pair by case.\n- Report the cases that moved.\n- An unanswered case is a loss for the system that did not answer.' },
    ],
  },
];
export const predictionKey: Record<string, [string, string]> = {
  b4: ['a', 'From the right: 6 and 1 give 6, 1 and 7 give 7, and 8 meets nothing. The result is `(8, 7, 6)`.'],
  a3: ['a', '`y.detach()` is the constant 6, so $z = 6w$ and the gradient is 6. Without the detach it would be $4w = 12$.'],
  p4: ['a', '$100 \\cdot (6 - 4) / 40 = 5$. The denominator is matched cases, not the ten that moved.'],
};

const cycle = (id: string) => ({ id: `cycle-${id}-1`, started_at: ago(30), assisted: false, independent_eligible_at: null });
export const exercises: T.Exercise[] = [
  {
    id: 'ex-center', slug: 'center-columns', version: 2, lesson_id: 'lesson-broadcasting', skill_id: 'shapes-broadcasting', title: 'Centre the columns', kind: 'code',
    prompt_md: 'Write `center_columns(x)` for a tensor of shape `(rows, features)`. Subtract each **column\'s** mean from that column, and return a new tensor.\n\n- Do not modify `x`.\n- Do not use a Python loop.\n- The result has the same shape as the input.',
    starter_code: 'import torch\n\n\ndef center_columns(x: torch.Tensor) -> torch.Tensor:\n    """Subtract the mean of each column of a (rows, features) tensor."""\n    return x - x.mean(dim=1)\n',
    tests: [
      { name: 'test_shape_is_kept', description: 'A (5, 3) input gives a (5, 3) output', hidden: false },
      { name: 'test_columns_have_zero_mean', description: 'Each output column averages to zero', hidden: false },
      { name: 'test_square_batch', description: 'Rows equal to features does not hide the wrong axis', hidden: true },
      { name: 'test_input_unchanged', description: 'The input tensor is not modified', hidden: true },
    ],
    hint_count: 3, hints_revealed: [], solution_revealed: false, cycle: cycle('center'),
  },
  {
    id: 'ex-gd', slug: 'gd-step', version: 1, lesson_id: 'lesson-autograd', skill_id: 'autograd-mechanics', title: 'One step of gradient descent', kind: 'code',
    prompt_md: 'Write `gd_step(w, loss, lr)`. Update `w` in place by one step, and leave its gradient cleared.',
    starter_code: 'import torch\n\n\ndef gd_step(w: torch.Tensor, loss: torch.Tensor, lr: float) -> None:\n    loss.backward()\n    w -= lr * w.grad\n',
    tests: [
      { name: 'test_moves_downhill', description: 'The loss falls after one step', hidden: false },
      { name: 'test_two_steps', description: 'The second step does not reuse the first gradient', hidden: true },
    ],
    hint_count: 2, hints_revealed: [{ level: 1, body_md: 'In-place changes to a leaf that requires grad are an error while recording. Where should the update happen?' }],
    solution_revealed: false, cycle: { ...cycle('gd'), assisted: true },
  },
  {
    id: 'ex-explain-paired', slug: 'explain-paired', version: 1, lesson_id: 'lesson-paired', skill_id: 'paired-comparison', title: 'Defend a release decision', kind: 'written',
    prompt_md: 'B passes 3 more cases than A out of 48, and breaks 2 cases that A handled. One of them invents an employer.\n\nIn about 120 words, say whether you would ship B, which numbers you rely on, and what you would check next.',
    starter_code: null, tests: [], hint_count: 1, hints_revealed: [], solution_revealed: false, cycle: cycle('paired'),
  },
];
export const hints: Record<string, string[]> = {
  'ex-center': ['Which dimension do you want to **disappear** when you average down a column?', '`x.mean(dim=0)` has shape `(features,)`. Line it up against `(rows, features)` from the right.', 'Return `x - x.mean(dim=0)`. The subtraction already creates a new tensor.'],
  'ex-gd': ['In-place changes to a leaf that requires grad are an error while recording. Where should the update happen?', 'Wrap the update in `torch.no_grad()`, then clear `w.grad`.'],
  'ex-explain-paired': ['Start with the decision, then the case that decides it. The average comes last.'],
};
export const solutions: Record<string, { code: string | null; explanation_md: string }> = {
  'ex-center': { code: 'import torch\n\n\ndef center_columns(x: torch.Tensor) -> torch.Tensor:\n    return x - x.mean(dim=0, keepdim=True)\n', explanation_md: 'Averaging over `dim=0` removes the row dimension and leaves one mean per column. `keepdim=True` is not required here, but it makes the intended stretch visible: `(1, features)` against `(rows, features)`.' },
  'ex-gd': { code: 'def gd_step(w, loss, lr):\n    loss.backward()\n    with torch.no_grad():\n        w -= lr * w.grad\n    w.grad = None\n', explanation_md: 'The update must not be recorded, and the gradient must not survive into the next step.' },
  'ex-explain-paired': { code: null, explanation_md: 'A strong answer blocks the release on the invented employer, cites 2 regressions beside the 5 improvements, and proposes a targeted retest instead of quoting the average.' },
};
export const passes: Record<string, (code: string) => boolean> = {
  'ex-center': (code) => /mean\(\s*(dim\s*=\s*|axis\s*=\s*)?0/.test(code),
  'ex-gd': (code) => /no_grad/.test(code) && /grad\s*=\s*None|zero_/.test(code),
};

const seedAttempt = (id: string, exercise: T.Exercise, minutes: number, status: T.AttemptStatus, extra: Partial<T.Attempt> = {}): T.Attempt => ({
  id, exercise_id: exercise.id, exercise_version: exercise.version, mode: 'submit', status, stdout: '', stderr: '',
  tests: exercise.tests.map((t) => ({ name: t.name, hidden: t.hidden, status: status === 'passed' ? 'passed' : 'failed', message: null, duration_ms: 4 })),
  duration_ms: 1240, environment: { python: '3.13', torch: 'fixture', device: 'cpu' }, assisted: false, hints_used: 0, solution_viewed: false,
  code: solutions[exercise.id]?.code ?? null, code_hash: fakeHash(id), explanation: null, created_at: ago(minutes), run_id: null, ...extra,
});
export const attempts: T.Attempt[] = [
  seedAttempt('att-seed-2', exercises[0]!, 2 * DAY, 'passed'),
  seedAttempt('att-seed-1', exercises[0]!, 11 * DAY, 'passed', { assisted: true, hints_used: 2 }),
  seedAttempt('att-seed-3', exercises[1]!, DAY, 'passed', { assisted: true, hints_used: 1 }),
];
const evidenceItem = (attempt_id: string, minutes: number, kind: string, summary: string) => ({ attempt_id, at: ago(minutes), kind, summary });
export const evidence: T.Evidence = {
  rows: graph.skills.filter((s) => s.state !== 'not_assessed').map((s) => ({
    skill_id: s.id, state: s.state, independent_passes: s.state === 'assisted' ? 0 : 1, assisted_passes: 1, failed: Math.max(0, s.attempts - 2),
    retained_at: s.state === 'retained' ? ago(2 * DAY) : null,
    items: s.id === 'shapes-broadcasting'
      ? [evidenceItem('att-seed-2', 2 * DAY, 'independent_pass', 'Centre the columns: 4 of 4 tests, no hints'), evidenceItem('att-seed-1', 11 * DAY, 'assisted_pass', 'Centre the columns: 4 of 4 tests, 2 hints')]
      : s.id === 'autograd-mechanics' ? [evidenceItem('att-seed-3', DAY, 'assisted_pass', 'One step of gradient descent: 2 of 2 tests, 1 hint')] : [],
  })),
};
export const reviews: (T.Review & { reference_md: string })[] = [
  { id: 'rev-1', skill_id: 'autograd-mechanics', prompt_md: 'Why does calling `backward()` twice without clearing gradients change the size of the update?', due_at: ago(200), interval_days: 2, history: [{ at: ago(3 * DAY), rating: 2 }], reference_md: 'Each call **adds** into `.grad`. The second update uses the sum of both gradients, so the step is larger than the learning rate suggests. Set gradients to `None` or call `zero_grad()` between steps.' },
  { id: 'rev-2', skill_id: 'task-spec-denominators', prompt_md: 'A system answers 45 of 50 cases and gets 36 right. Give both pass rates, and say which one you would report first.', due_at: ago(90), interval_days: 4, history: [{ at: ago(6 * DAY), rating: 3 }, { at: ago(10 * DAY), rating: 2 }], reference_md: 'End to end: $36/50 = 72\\%$. Conditional on an answer: $36/45 = 80\\%$. Report the first: a user who gets no answer has not been served.' },
  { id: 'rev-3', skill_id: 'dtype-device', prompt_md: 'What dtype do you get from `torch.tensor([1, 2]) / 2`?', due_at: ahead(2 * DAY), interval_days: 6, history: [{ at: ago(4 * DAY), rating: 3 }], reference_md: '`float32`: true division promotes integers to the default float type.' },
];

// On the first day nothing is read, tried or helped with.
if (scenario() === 'fresh') {
  attempts.length = 0;
  for (const l of lessons) l.progress = { completed_sections: [] };
  for (const e of exercises) { e.hints_revealed = []; e.cycle = { ...e.cycle!, assisted: false }; }
}
