// Security checks of server.mjs and of the reports that read its logs: hostile requests against the real server, started here
// on a free port with a dummy key, a stand-in for the Claude API and logs in a temporary folder. No LLM call.
//   node eval/eval_server.mjs [--strict] [--verbose]
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)), verbose = process.argv.includes('--verbose');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'graphrag-')), FB = path.join(dir, 'feedback.jsonl'), CHK = path.join(dir, 'checks.jsonl');
const listen = s => new Promise(done => s.listen(0, '127.0.0.1', () => done(s.address().port)));
let bad = 0, n = 0;
const ok = (name, pass, got) => { n++; if (!pass) bad++; if (!pass || verbose) console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass ? '' : ' · got ' + JSON.stringify(got)}`); };

// the stand-in refuses every request, with a text that must not reach the browser
let calls = 0;
const api = http.createServer((q, r) => { q.resume(); q.on('end', () => { calls++; r.writeHead(400, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"invalid_request_error","message":"INTERNAL-DETAIL"}}'); }); });
const apiPort = await listen(api), probe = net.createServer(), PORT = await listen(probe);
await new Promise(done => probe.close(done));
const server = spawn(process.execPath, [path.join(root, 'server.mjs')], { cwd: dir, env: { ...process.env, PORT, ANTHROPIC_API_KEY: 'dummy',
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + apiPort, GRAPHRAG_FEEDBACK_LOG: FB, GRAPHRAG_CHECK_LOG: CHK } });
let err = '', gone = false;
process.on('exit', () => { if (!gone) server.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* left in the temp folder */ } });
server.stderr.on('data', d => { err += d; }); server.on('exit', () => { gone = true; });
await Promise.race([new Promise(done => server.stdout.once('data', done)), new Promise(done => server.once('exit', done))]);
if (gone) { console.error('server.mjs did not start (npm install?):\n' + err.slice(-600)); process.exit(1); }

const HOST = 'localhost:' + PORT, JSON_TYPE = { 'content-type': 'application/json' };
const send = (url, { method = 'GET', headers = {}, body, at = '127.0.0.1' } = {}) => new Promise(done => {
  const q = http.request({ host: at, port: PORT, path: url, method, headers: { host: HOST, ...headers }, agent: false }, r => {
    let t = ''; r.setEncoding('utf8'); r.on('data', c => { t += c; }); r.on('end', () => done({ code: r.statusCode, text: t, headers: r.headers })); });
  q.on('error', e => done({ code: e.code, text: '', headers: {} })); q.end(body && (typeof body === 'string' ? body : JSON.stringify(body))); });
const post = (url, body, headers) => send(url, { method: 'POST', headers: { ...JSON_TYPE, origin: 'http://' + HOST, ...headers }, body });
const raw = text => new Promise(done => { const s = net.connect(PORT, '127.0.0.1', () => s.write(text)); let t = ''; s.on('data', d => { t += d; }); s.on('close', () => done(t)); s.on('error', () => done(t)); setTimeout(() => s.destroy(), 400); });
const chat = { messages: [{ role: 'user', content: 'x' }] }, rating = { fb_id: 'abcdef123', kind: 'llm', rating: 'down', question: 'q', answer: 'a' };

// 1. the page itself still works
let r = await send('/');
ok('the page loads', r.code === 200 && /<html/i.test(r.text), r.code);
const csp = r.headers['content-security-policy'] || '';
ok('the page may run only its own scripts and may not be framed', /script-src 'self'(;|$)/.test(csp) && /default-src 'none'/.test(csp) && /frame-ancestors 'none'/.test(csp) && r.headers['x-content-type-options'] === 'nosniff', csp);
ok('no inline script in the page', !/<script(?![^>]*\ssrc=)/i.test(r.text) && !/\son[a-z]+\s*=/i.test(r.text), 'inline script');
for (const h of ['localhost', '127.0.0.1', '[::1]']) { r = await send('/api/health', { headers: { host: h + ':' + PORT } }); ok('health as ' + h, r.code === 200, r.code); }
r = await post('/api/messages', chat); ok('a question from the page reaches Claude', r.code === 200 && calls === 1, [r.code, calls]);
ok('the API error text stays on the server', !r.text.includes('INTERNAL-DETAIL') && /"code":"bad_request"/.test(r.text), r.text);
r = await send('/api/messages', { method: 'POST', headers: JSON_TYPE, body: chat }); ok('a local program without Origin (curl) still works', r.code === 200 && calls === 2, r.code);

// 2. other web pages cannot use the server
for (const [name, headers, want] of [
  ['another site', { origin: 'https://evil.example' }, 403], ['another local app', { origin: 'http://localhost:3000' }, 403], ['a sandboxed page', { origin: 'null' }, 403],
  ['another https origin', { origin: 'https://' + HOST }, 403], ['an origin that starts like this one', { origin: 'http://' + HOST + '0' }, 403],
  ['a name that starts with localhost', { host: 'localhost.evil.example:' + PORT, origin: 'http://localhost.evil.example:' + PORT }, 403],
  ['a rebound name', { host: 'evil.example:' + PORT, origin: 'http://evil.example:' + PORT }, 403], ['another site that passes for a form', { origin: 'https://evil.example', 'content-type': 'text/plain' }, 403],
  ['a form type that mentions JSON', { 'content-type': 'text/plain; x=application/json' }, 415], ['a request without a JSON type', { 'content-type': 'text/plain' }, 415]]) for (const url of ['/api/messages', '/api/feedback', '/api/checks']) {
  r = await post(url, url === '/api/messages' ? chat : url === '/api/feedback' ? rating : { flags: [] }, headers); ok(`${url} refuses ${name}`, r.code === want, r.code); }
r = await send('/js/data.js', { headers: { host: 'evil.example' } }); ok('files are not served under another name', r.code === 403, r.code);
r = await send('/api/messages', { method: 'POST', body: chat }); ok('a request that names no type', r.code === 415, r.code);
r = await send('/api/messages', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
ok('no other page is allowed in by CORS', r.code !== 200 && !Object.keys(r.headers).some(h => h.startsWith('access-control')), r.headers);
r = await send('/', { at: '::1', headers: { host: '[::1]:' + PORT } }); const v6 = r.code === 200;   // a computer without IPv6 has no second listener
if (v6) { r = await send('/api/messages', { method: 'POST', at: '::1', headers: { ...JSON_TYPE, host: '[::1]:' + PORT, origin: 'https://evil.example' }, body: chat }); ok('the IPv6 address refuses another site too', r.code === 403, r.code); }
ok('none of these reached Claude or a log', calls === 2 && !fs.existsSync(FB) && !fs.existsSync(CHK), calls);

// 3. malformed requests do not stop it, and files outside public/ stay out of reach
for (const url of ['/%', '/%00', '/%E0%A4%A', '/js/%', '/%2e%2e%2fpackage.json', '/..%5c.env', '/../.env', '//evil.example/x', '/.env']) {
  r = await send(url); ok('GET ' + url, [400, 403, 404].includes(r.code), r.code); }
const line = await raw(`GET http://[ HTTP/1.1\r\nHost: ${HOST}\r\nConnection: close\r\n\r\n`); ok('a target that is no URL', /^HTTP\/1\.1 400/.test(line), line.slice(0, 40));
for (const body of ['', '{', 'null', '[]', '1', '{"messages":[]}']) { r = await post('/api/messages', body); ok('chat body ' + JSON.stringify(body), r.code === 400, r.code); }
r = await post('/api/feedback', { ...rating, comment: 'x'.repeat(3e5) }); ok('an oversized record', [400, 'ECONNRESET', 'EPIPE'].includes(r.code), r.code);
r = await send('/api/messages', { method: 'PUT', headers: JSON_TYPE, body: '{}' }); ok('other methods', r.code === 405, r.code);
r = await send('/api/health'); ok('still running after all that', r.code === 200 && !gone, r.code);

// 4. the source PDFs: the ones the page cites, and nothing else in doc/
const SRC = JSON.parse(fs.readFileSync(path.join(root, 'ingest/sources.json'), 'utf8')).documents.map(d => d.file);
const pdfs = await Promise.all(SRC.map(f => send('/doc/' + f)));
ok(`all ${SRC.length} source PDFs open`, pdfs.every(p => p.code === 200 && p.headers['content-type'] === 'application/pdf' && p.text.startsWith('%PDF')), SRC.filter((f, i) => pdfs[i].code !== 200));
for (const url of ['/doc/', '/doc/external/', '/doc/external/law/x.pdf', '/doc/../.env', '/doc/%2e%2e/.env', '/doc/oic/../../ingest/sources.json', '/doc/' + SRC[0].toLowerCase(), '/doc/' + SRC[0] + '/', '/doc//' + SRC[0], '/ingest/sources.json', '/DOC/' + SRC[0]]) {
  r = await send(url); ok('GET ' + url, [400, 403, 404].includes(r.code), r.code); }
r = await send('/doc/' + SRC[0], { headers: { host: 'evil.example' } }); ok('a PDF is not served under another name', r.code === 403, r.code);

// 5. what reaches the logs keeps its shape, and the reports survive a log that does not
const TRAP = 'x\n# INJECTED\n[link](https://evil.example) ![i](https://evil.example/i.png) <img src=x onerror=1> \u001b[31m';
await post('/api/feedback', { ...rating, question: TRAP, comment: TRAP, route: { plans: [1, 'p1', TRAP], covs: 'x', oos: TRAP, more: TRAP }, facts: [{ t: TRAP, s: '"><b>', v: TRAP, z: 1 }, 7] });
await post('/api/checks', { chat_id: 'abcd1234', turn: 1, plans: ['p1', TRAP], covs: [], flags: [{ kind: 'number', level: 'high', about: TRAP, note: TRAP }] });
const lastOf = f => JSON.parse(fs.readFileSync(f, 'utf8').trim().split('\n').pop()), fb = lastOf(FB), ck = lastOf(CHK);
ok('feedback keeps ids only', JSON.stringify(fb.route.plans) === '["p1"]' && !fb.route.covs.length && fb.route.oos === null && !('more' in fb.route) && fb.facts.length === 1 && fb.facts[0].s === null && !('z' in fb.facts[0]), [fb.route, fb.facts]);
ok('no line break or control character in a finding', ck.plans.length === 1 && !/[\u0000-\u001f]/.test(ck.flags[0].about + ck.flags[0].note), ck);
fs.appendFileSync(FB, [{ ...rating, fb_id: 'oldrecord1', route: { plans: [1] }, reasons: 'x', cited: 5 }, { ...rating, fb_id: 'oldrecord2', route: 'x' }, { ...rating, fb_id: 'oldrecord3', question: { toString: 1 }, comment: { toString: 1 }, ts: { toString: 1 }, kind: { toString: 1 } }, null, { fb_id: 7, rating: 'down' }].map(x => JSON.stringify(x)).join('\n') + '\nnot json\n');
fs.appendFileSync(CHK, [{ flags: [{ kind: TRAP, level: 'high', about: TRAP }], plans: 1, chat_id: TRAP, model: TRAP, turn: TRAP }, { flags: 1 }, { flags: [{ kind: 'number', level: 'high', about: { toString: 1 } }], ts: { toString: 1 }, model: { toString: 1 } }, null].map(x => JSON.stringify(x)).join('\n') + '\nnot json\n');
// the tools write into out/reports of the folder they stand in, so they run from a copy
for (const d of ['tools', 'eval', 'public/js']) fs.mkdirSync(path.join(dir, d), { recursive: true });
fs.cpSync(path.join(root, 'public/js'), path.join(dir, 'public/js'), { recursive: true });
['tools/md.mjs', 'tools/feedback_report.mjs', 'tools/check_report.mjs', 'eval/chat_replay.mjs'].forEach(f => fs.copyFileSync(path.join(root, f), path.join(dir, f)));
await Promise.all([['feedback_report', FB, 'feedback'], ['check_report', CHK, 'checks']].map(([tool, log, out]) => new Promise(done => {
  const p = spawn(process.execPath, [path.join(dir, 'tools', tool + '.mjs'), '--log', log]); let e = ''; p.stderr.on('data', d => { e += d; });
  p.on('close', code => { ok(tool + ' reads a damaged log', code === 0, e.slice(-300)); const f = path.join(dir, 'out/reports', out + '.md');
    const t = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
    ok(tool + ' shows log text as text', t.includes('INJECTED') && !/^#+ INJECTED/m.test(t) && !/(?<!\\)\]\(https:\/\/evil/.test(t) && !/<img/.test(t) && !t.includes('\u001b'), t.slice(0, 900)); done(); }); })));

if (!gone) { const end = new Promise(done => server.once('exit', done)); server.kill(); await end; }   // Windows keeps its folder while it runs
api.close();
console.log(`server and logs: ${n - bad}/${n} checks passed`);
if (bad && process.argv.includes('--strict')) process.exitCode = 1;
