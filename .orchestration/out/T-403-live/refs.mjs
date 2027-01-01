import fs from 'node:fs'; const tok = fs.readFileSync(process.env.R + '/data/token', 'utf8').trim();
const api = async (m, p, b) => { const r = await fetch('http://127.0.0.1:8403/api/research' + p, { method: m, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: b && JSON.stringify(b) }); const t = await r.text(); if (!r.ok) throw new Error(`${r.status} ${p} ${t}`); return t && JSON.parse(t); };
const text = 'Table 2 shows the gain [12]. Figure 3 agrees. Accuracy rose to 70%.';
const p = await api('POST', '/papers', { title: 'Synthetic: references are not numbers', authors: ['A. Example'], abstract: text });
let r = await api('POST', `/papers/${p.id}/reviews`, {}); const q = (await api('GET', `/papers/${p.id}/passages`)).items[0];
for (const c of ['The gain was 2 points', 'The gain was 12 points', 'The gain was 3 points', 'Accuracy rose to 70%']) r = await api('POST', '/claims', { review_id: r.id, version: r.version, text: c, by: 'authors', kind: 'claim', stance: 'supported', evidence: [{ passage_id: q.id, start: 0, end: [...q.text].length, relation: 'supports' }] });
for (const c of r.claims) console.log(c.text, '=>', JSON.stringify(c.missing_numbers ?? c.missing ?? c));
console.log(r.blockers);
