// Summarises what the answer checker found while the app was used (server.mjs, POST /api/checks -> feedback/checks.jsonl).
//   node tools/check_report.mjs [--log <path>]     -> out/reports/checks.md (+ short summary on stdout)
// The log has no question or answer text. The link opens the chat in the browser it was asked in.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { D } from '../eval/chat_replay.mjs';
import { md, text, list } from './md.mjs';

const args = process.argv.slice(2), at = args.indexOf('--log');
const LOG = at >= 0 ? args[at + 1] : new URL('../feedback/checks.jsonl', import.meta.url);
const OUT = new URL('../out/reports/checks.md', import.meta.url), PORT = process.env.PORT || 5273;
const KINDS = new Function(readFileSync(new URL('../public/js/check.js', import.meta.url), 'utf8') + ';return makeChecker.KINDS')();
if (!existsSync(LOG)) { console.log('ยังไม่มีผลตรวจ (ไม่พบ feedback/checks.jsonl) ถามในแชทก่อนอย่างน้อยหนึ่งคำถาม'); process.exit(0); }

let broken = 0;
const all = readFileSync(LOG, 'utf8').split('\n').filter(l => l.trim()).flatMap(l => {
  try { const r = JSON.parse(l); if (!Array.isArray(r.flags)) throw 0;
    return [{ ...r, ts: text(r.ts), model: text(r.model), plans: list(r.plans), covs: list(r.covs), flags: r.flags.filter(f => f && typeof f === 'object').map(f => ({ ...f, kind: text(f.kind) })) }]; } catch { broken++; return []; } });
const rows = all.filter(r => !r.skipped), high = r => r.flags.some(f => f.level === 'high');
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '–';
const name = (xs, id) => (xs.find(x => x.id === id) || { name: id }).name;
const L = ['# ผลตรวจคำตอบอัตโนมัติ', '',
  `ตรวจ ${rows.length} คำตอบ · ควรดู ${rows.filter(high).length} (${pct(rows.filter(high).length, rows.length)}) · มีแค่ข้อสังเกตเล็กน้อย ${rows.filter(r => r.flags.length && !high(r)).length}`
  + (all.length > rows.length ? ` · ไม่ได้ตรวจ ${all.length - rows.length} (AI ค้นข้อมูลเอง)` : '') + (broken ? ` · ข้ามบรรทัดเสีย ${broken}` : ''), '',
  '| สิ่งที่พบ | คำตอบ |', '|---|---|'];
Object.entries(KINDS).forEach(([k, label]) => { const n = rows.filter(r => r.flags.some(f => f.kind === k)).length; if (n) L.push(`| ${label} | ${n} |`); });
const models = [...new Set(rows.map(r => r.model || '?'))];
if (models.length > 1) { L.push('', '| โมเดล | ตรวจ | ควรดู |', '|---|---|---|');
  models.forEach(m => { const x = rows.filter(r => (r.model || '?') === m); L.push(`| ${md(m)} | ${x.length} | ${x.filter(high).length} (${pct(x.filter(high).length, x.length)}) |`); }); }
L.push('', '## คำตอบที่ควรดู (ใหม่สุดก่อน)', '');
rows.filter(high).reverse().slice(0, 50).forEach(r => {
  L.push(`### ${new Date(r.ts).toLocaleString('sv-SE').slice(0, 16)} · ${md(r.plans.map(p => name(D.plans, p)).join(', ')) || 'ทุกแผน'} · ${md(r.covs.map(c => name(D.coverages, c)).join(', ')) || 'เรื่องทั่วไป'}`, '',
    `${/^[a-z0-9]{4,40}$/i.test(r.chat_id || '') ? `[เปิดแชท](http://localhost:${PORT}/#c=${r.chat_id}) ` : ''}คำตอบที่ ${md(r.turn)} · ${md(r.model || '?')}`, '', ...r.flags.map(f => `- **${KINDS[f.kind] || md(f.kind)}** ${md(f.about)}: ${md(f.note)}`), '');
});
mkdirSync(new URL('../out/reports/', import.meta.url), { recursive: true });
writeFileSync(OUT, L.join('\n') + '\n', 'utf8');
console.log(L[2] + '\nรายงาน out/reports/checks.md');
