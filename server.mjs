// Local server for the GraphRAG insurance map.
// Serves ./public and the source PDFs, and proxies chat turns to the Claude API, so the API key stays on this machine.
// The tool loop runs in the browser (public/js/claude-local.js) because the tools drive the graph UI.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, 'public');
// not 5173: that is Vite's default, and a Vite app on [::1]:5173 would answer http://localhost:5173 instead of this server
const PORT = Number(process.env.PORT || 5273);
const MODEL = process.env.GRAPHRAG_MODEL || 'claude-haiku-5-5';
const EFFORT = process.env.GRAPHRAG_EFFORT || 'medium';
// The models the chat's model picker offers, cheapest first. The browser may only choose from this list; anything else
// gets MODEL. A GRAPHRAG_MODEL outside the list is added to it, so the default can always be picked again.
const MODELS = [
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', note: 'เร็วและประหยัดที่สุด' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', note: 'ตอบคำถามซับซ้อนได้ดีขึ้น' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', note: 'เก่งที่สุด ช้าและแพงที่สุด' },
];
if (!MODELS.some(m => m.id === MODEL)) MODELS.push({ id: MODEL, label: MODEL, note: 'ตั้งใน GRAPHRAG_MODEL' });
const pickModel = id => (MODELS.some(m => m.id === id) ? id : MODEL);
// Server-side fallback re-runs a request that a safety classifier declines on another model. Claude Haiku 5.5 has none
// (a declined request stays declined, and a list of fallback models is a 400), so only other models get the parameter.
// A refusal reaches the browser as stop_reason "refusal" either way (claude-local.js).
const hasFallback = model => !/haiku/i.test(model);

// Resolves ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or an `ant auth login` profile.
const client = new Anthropic();

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.pdf': 'application/pdf', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

// The page loads nothing from other hosts and has no inline script, so injected markup could not run or send anything out.
// Inline styles stay allowed: Cytoscape and the page set them.
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; "
    + "connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin'
};

// The PDFs behind the answers, by the name the page asks for ("/doc/oic/46-2567_cmi.pdf"). Only the documents in sources.json:
// doc/ may hold other files on this machine.
const SOURCES = JSON.parse(fs.readFileSync(path.join(here, 'ingest', 'sources.json'), 'utf8'));
const PDFS = new Map(SOURCES.documents.map(d => ['/doc/' + d.file, path.join(here, SOURCES.source_dir, d.file)]));

function serveStatic(req, res) {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }   // "/%"
  if (urlPath.includes('\0')) { res.writeHead(400).end(); return; }   // fs.readFile throws on it
  const pdf = PDFS.get(urlPath), file = pdf || path.normalize(path.join(PUBLIC, urlPath === '/' ? 'index.html' : urlPath));
  if (!pdf && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
    const ext = path.extname(file);
    // revalidate code and markup on every load so edits show up without a hard refresh; fonts rarely change
    const cache = ['.html', '.js', '.mjs', '.css'].includes(ext) ? 'no-cache' : 'public, max-age=86400';
    res.writeHead(200, { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': cache }).end(buf);
  });
}

// the longest real chat request is about 0.3 million characters; a feedback record is far smaller
const CHAT_MAX = 1e6, RECORD_MAX = 2e5;
function readJson(req, max) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', c => {
      if (body.length + c.length > max) { reject(new Error('body too large')); body = ''; req.removeAllListeners('data').resume(); }   // drop the rest unread
      else body += c;
    });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function errorCode(e) {
  if (e instanceof Anthropic.APIUserAbortError) return 'cancelled';
  if (e instanceof Anthropic.RateLimitError) return 'rate_limited';
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return 'auth_error';
  if (e instanceof Anthropic.BadRequestError) return 'bad_request';
  if (e instanceof Anthropic.APIConnectionError) return 'connection_error';
  if (e instanceof Anthropic.APIError) return 'upstream_error';
  if (e && /credential|api.?key|auth/i.test(e.message || '')) return 'auth_error';
  return 'upstream_error';
}

// POST /api/messages  { messages, tools? }  ->  NDJSON stream:
//   {"type":"text","text":"<delta>"} ...  then  {"type":"done","message":{content,stop_reason,model}}
//   or {"type":"error","code":"...","message":"..."}
async function handleMessages(req, res) {
  let body;
  try { body = await readJson(req, CHAT_MAX); } catch { res.writeHead(400).end(); return; }
  if (!body || !Array.isArray(body.messages) || !body.messages.length) { res.writeHead(400).end(); return; }

  res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
  const send = obj => res.write(JSON.stringify(obj) + '\n');
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); });

  // a caller may ask for less effort on a small job (the chat title); anything else keeps the server default
  const effort = ['low', 'medium', 'high'].includes(body.effort) ? body.effort : EFFORT;
  // the model picked in the chat (one of MODELS); a caller that names none, like the chat title, gets the default
  const model = pickModel(body.model);
  const params = {
    model,
    max_tokens: 16000,
    output_config: { effort },
    messages: body.messages,
    ...(hasFallback(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {})
  };
  if (Array.isArray(body.tools) && body.tools.length) {
    params.tools = body.tools.map(t => ({
      name: String(t.name), description: String(t.description || ''), input_schema: t.input_schema,
      eager_input_streaming: true
    }));
  }

  try {
    const stream = client.beta.messages.stream(params, { signal: ac.signal });
    stream.on('text', delta => send({ type: 'text', text: delta }));
    const msg = await stream.finalMessage();
    send({ type: 'done', message: { content: msg.content, stop_reason: msg.stop_reason, model: msg.model } });
  } catch (e) {
    const code = errorCode(e);
    if (code !== 'cancelled') console.error(`[api] ${code}:`, e && e.message);
    if (!res.writableEnded) send({ type: 'error', code, message: code });   // the details stay in this console
  }
  res.end();
}

// POST /api/feedback  one rating snapshot per call  ->  appended to feedback/feedback.jsonl
// The log is append-only: a changed or withdrawn rating is a new line with the same fb_id; readers keep the last one
// (tools/feedback_report.mjs). Fields are checked and capped so a bad client cannot write junk or huge lines.
const FEEDBACK_LOG = process.env.GRAPHRAG_FEEDBACK_LOG || path.join(here, 'feedback', 'feedback.jsonl');
const FB_REASONS = new Set(['wrong_fact', 'off_topic', 'bad_cite', 'incomplete', 'unclear', 'other']);
const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
// one line of text: a line break or control character in a log field would become markup in the reports (tools/)
const line = (v, n) => str(v, n).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
const ids = v => Array.isArray(v) ? v.filter(x => typeof x === 'string' && /^[a-z0-9_]{1,40}$/.test(x)).slice(0, 20) : [];
// the shapes the page sends: routeSummary() and the status pills shown with the answer (app.js)
const cleanRoute = r => r && typeof r === 'object' ? { ...Object.fromEntries(['plans', 'covs', 'topics', 'events', 'factors', 'flags', 'qtype', 'vehicle'].map(k => [k, ids(r[k])])),
  oos: /^[a-z0-9_:]{1,60}$/.test(r.oos || '') ? r.oos : null } : null;
const cleanFacts = v => Array.isArray(v) ? v.filter(f => f && typeof f === 'object').slice(0, 40).map(f => ({ t: line(f.t, 120), s: /^[CKNU]$/.test(f.s) ? f.s : null, v: line(f.v, 80) })) : [];
function cleanFeedback(b) {
  if (!b || typeof b !== 'object' || !/^[a-z0-9]{6,40}$/i.test(b.fb_id || '')) return null;
  if (![null, 'up', 'down'].includes(b.rating ?? null)) return null;
  if (!['llm', 'preset', 'oos'].includes(b.kind)) return null;
  return {
    ts: new Date().toISOString(), fb_id: b.fb_id, chat_id: line(b.chat_id, 40) || null, kind: b.kind, server_model: MODEL,
    // the model that answered, as the API reported it (null for preset answers and chats from before the picker)
    model: /^[a-z0-9.-]{1,60}$/.test(b.model || '') ? b.model : null,
    rating: b.rating ?? null,
    reasons: Array.isArray(b.reasons) ? [...new Set(b.reasons.filter(r => FB_REASONS.has(r)))] : [],
    comment: str(b.comment, 2000), question: str(b.question, 4000), answer: str(b.answer, 20000),
    cited: Array.isArray(b.cited) ? b.cited.filter(c => typeof c === 'string' && /^[a-z0-9_]{1,80}$/.test(c)).slice(0, 60) : [],
    facts: cleanFacts(b.facts), route: cleanRoute(b.route),
    data_built: line(b.data_built, 20) || null, client_ts: line(b.client_ts, 40) || null
  };
}
// one cleaned record per request, appended as a JSON line; a log that has grown past LOG_MAX takes no more
const LOG_MAX = 50e6;
async function handleLog(req, res, clean, log) {
  let body;
  try { body = await readJson(req, RECORD_MAX); } catch { res.writeHead(400).end(); return; }
  const rec = clean(body);
  if (!rec) { res.writeHead(400, { 'content-type': 'application/json' }).end('{"ok":false}'); return; }
  try {
    await fs.promises.mkdir(path.dirname(log), { recursive: true });
    const { size } = await fs.promises.stat(log).catch(() => ({ size: 0 }));
    if (size > LOG_MAX) { console.error('[log]', path.basename(log), 'is full, move it away to log again'); res.writeHead(507).end(); return; }
    await fs.promises.appendFile(log, JSON.stringify(rec) + '\n', 'utf8');
  } catch (e) {
    console.error('[log]', path.basename(log), e.message);
    res.writeHead(500).end(); return;
  }
  res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
}

// POST /api/checks  what check.js found in one answer  ->  appended to feedback/checks.jsonl
// Findings only: the page does not send the question or the answer, and any other field is dropped here.
const CHECK_LOG = process.env.GRAPHRAG_CHECK_LOG || path.join(here, 'feedback', 'checks.jsonl');
const count = v => Number.isInteger(v) && v >= 0 && v < 1e4 ? v : 0;
function cleanCheck(b) {
  if (!b || typeof b !== 'object' || !Array.isArray(b.flags)) return null;
  return {
    ts: new Date().toISOString(), chat_id: /^[a-z0-9]{4,40}$/i.test(b.chat_id || '') ? b.chat_id : null, turn: count(b.turn),
    model: /^[a-z0-9.-]{1,60}$/.test(b.model || '') ? b.model : null, plans: ids(b.plans), covs: ids(b.covs), skipped: b.skipped === true,
    cited: count(b.cited), numbers: count(b.numbers),
    flags: b.flags.slice(0, 40).filter(f => f && /^[a-z_]{1,30}$/.test(f.kind || ''))
      .map(f => ({ kind: f.kind, level: f.level === 'high' ? 'high' : 'low', about: line(f.about, 80), note: line(f.note, 200) }))
  };
}

// Listening on loopback keeps other machines out, but not other web pages open in the same browser: one could POST here and
// spend the API key, or reach this server under its own name (DNS rebinding) and read the replies. So a request must name
// this server, and a POST must come from the page itself. Browsers always send Origin with a POST; curl sends none.
const HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'].flatMap(h => PORT === 80 ? [h, h + ':80'] : [h + ':' + PORT]));
function refusal(req) {
  const host = String(req.headers.host || '').toLowerCase(), origin = req.headers.origin;
  if (!HOSTS.has(host)) return 403;
  if (req.method !== 'POST') return 0;
  if (origin !== undefined && origin !== 'http://' + host) return 403;
  return /^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '') ? 0 : 415;   // other types need no preflight
}

function app(req, res) {
  Object.entries(HEADERS).forEach(([k, v]) => res.setHeader(k, v));
  const no = refusal(req);
  if (no) { res.writeHead(no, { connection: 'close' }).end(); return; }
  if (req.url === '/api/checks' && req.method === 'POST') {
    handleLog(req, res, cleanCheck, CHECK_LOG).catch(e => { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); });
    return;
  }
  if (req.url === '/api/feedback' && req.method === 'POST') {
    handleLog(req, res, cleanFeedback, FEEDBACK_LOG).catch(e => { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); });
  } else if (req.url === '/api/health' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, model: MODEL, models: MODELS }));
  } else if (req.url === '/api/messages' && req.method === 'POST') {
    handleMessages(req, res).catch(e => { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); });
  } else if (req.method === 'GET') {
    serveStatic(req, res);
  } else {
    res.writeHead(405).end();
  }
}

// Loopback only, on both IPv4 and IPv6. A browser may try ::1 first for "localhost"; listening there too means
// http://localhost:PORT reaches this server, not another program that holds [::1]:PORT.
http.createServer(app).listen(PORT, '127.0.0.1', () => {
  console.log(`GraphRAG map: http://localhost:${PORT}  (model ${MODEL}, effort ${EFFORT})`);
});
http.createServer(app).on('error', e => {
  // no IPv6 loopback (EADDRNOTAVAIL, EAFNOSUPPORT): localhost then resolves to 127.0.0.1 and works as it is
  if (e.code === 'EADDRINUSE') console.warn(`[::1]:${PORT} is held by another program, so http://localhost:${PORT} may open that program. Use http://127.0.0.1:${PORT}.`);
}).listen(PORT, '::1');
