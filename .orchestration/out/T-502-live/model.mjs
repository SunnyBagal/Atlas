// A fake model on loopback, for the live run of LOOM. It speaks the Ollama protocol. Nothing leaves this computer and no real model is called.
// It answers in the wrong form until the system text holds the rule RULE, so a promoted prompt is proven to reach the model.
import http from 'node:http'; import { appendFileSync } from 'node:fs';
const [port, log] = [Number(process.argv[2]), process.argv[3]];
http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const send = (x) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(x)); };
  if (req.url === '/api/tags') return send({ models: [] });
  if (req.url !== '/api/chat') { res.writeHead(404); return res.end('{}'); }
  const { messages } = JSON.parse(body); const rule = messages[0].content.includes('RULE-502');
  appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), rule, last: String(messages.at(-1).content).slice(0, 80) }) + '\n');
  setTimeout(() => send({ message: { content: rule ? '{"summary":"Synthetic answer in the right form."}' : 'This is not JSON.' }, prompt_eval_count: 10, eval_count: 5 }), 400);
}).listen(port, '127.0.0.1');
