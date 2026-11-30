// BusinessOS Voice — tiny zero-dependency server.
// Serves ./public. If ANTHROPIC_API_KEY is set, also offers POST /api/parse for
// better extraction. Without a key the app is 100% rule-based in the browser.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.env.PORT) || 3000;
const API_KEY = process.env.ANTHROPIC_API_KEY || '';
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

const SYSTEM = `You extract shop ledger entries from Hindi/Hinglish speech (Roman or Devanagari) for an Indian kirana shop.
Return ONLY JSON: {"entries":[{"type":"sale|udhaar|jama","customer":string|null,"item":string|null,"qty":number|null,"unit":string|null,"amount":number|null}]}
Rules: udhaar = credit given to a customer (udhaar/udhar/baaki/credit/khata). jama = customer paid back (jama/wapas/chukaya).
sale = cash sale (bika/bikri/becha, or diya without udhaar). amount is rupees. Convert Hindi number words (dhai sau=250, dedh sau=150).
Never invent: if the amount or customer was not said, use null. One sentence can contain several entries.`;

async function llmParse(text) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 600, system: SYSTEM, messages: [{ role: 'user', content: text }] }),
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const body = await res.json();
    const out = (body.content || []).map(b => b.text || '').join('');
    const json = out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1);
    const parsed = JSON.parse(json);
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } finally { clearTimeout(timer); }
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/config') return send(res, 200, { llm: Boolean(API_KEY) });
  if (url.pathname === '/api/parse' && req.method === 'POST') {
    if (!API_KEY) return send(res, 404, { error: 'no llm configured' });
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 4000) return send(res, 413, { error: 'too large' }); }
    try {
      const { text } = JSON.parse(raw || '{}');
      if (!text || typeof text !== 'string') return send(res, 400, { error: 'text required' });
      return send(res, 200, { entries: await llmParse(text.slice(0, 500)) });
    } catch (err) {
      console.error('llm parse failed:', err.message); // never log the transcript itself
      return send(res, 502, { error: 'llm failed' });
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep)) return send(res, 403, 'forbidden', 'text/plain');
  try {
    send(res, 200, await readFile(file), TYPES[path.extname(file)] || 'application/octet-stream');
  } catch {
    send(res, 404, 'not found', 'text/plain');
  }
});

server.listen(PORT, () => {
  console.log(`BusinessOS Voice running at http://localhost:${PORT}`);
  console.log(API_KEY ? `LLM extraction ON (${MODEL}), rule-based fallback always on.` : 'No API key: rule-based parser only (this is fine).');
});
