// E1: runs the page's own router (public/js/route.js) and retrieval (public/js/context.js, which uses
// public/js/search.js and public/js/rules.js) on eval/cases/questions.json and reports what passes.
//   node eval/eval_route.mjs               table + summary, writes out/eval/eval.md
//   node eval/eval_route.mjs --fail        list only the failing questions
//   node eval/eval_route.mjs --strict      exit 1 if a question without `target` fails (regression guard)
//   node eval/eval_route.mjs --ablate      also compare context size and gold-clause recall with each new retrieval step off
// `clauses` passes when one of them is among the clauses build() sends to Claude (the same function the page runs).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
const js = new URL('../public/js/', import.meta.url);
const D = new Function(readFileSync(new URL('data.js', js), 'utf8') + ';return DATA')();
const R = new Function(readFileSync(new URL('route.js', js), 'utf8') + ';return makeRouter')()(D);
const load = (f, name) => existsSync(new URL(f, js)) ? new Function(readFileSync(new URL(f, js), 'utf8') + ';return ' + name)() : null;
const S = load('search.js', 'makeSearch')(D);
const mkRules = load('rules.js', 'makeRules');
const CX = load('context.js', 'makeContext')(D, { router: R, search: S, rules: mkRules ? mkRules(D) : null });
const Q = JSON.parse(readFileSync(new URL('cases/questions.json', import.meta.url), 'utf8')).questions;

const same = (hit, id) => hit === id || hit.startsWith(id + '_p');
const known = id => Object.keys(D.clauses).some(k => same(k, id));
const bad = Q.flatMap(q => (q.clauses || []).filter(id => !known(id)).map(id => `${q.id}: ไม่มี clause ${id}`));
if (bad.length) { console.error(bad.join('\n')); process.exit(2); }

const args = process.argv.slice(2);
const rows = Q.map(q => {
  const r = R.route(q.q), flags = r.flags || [];
  // what ask() in app.js does: a question wholly out of scope or off topic never reaches retrieval
  const reaches = !r.offtopic && !(r.oos && !r.oos.partial);
  const built = reaches ? CX.build(q.q) : null;
  const sent = built ? built.allowed : [];
  const hits = built ? built.ctx.text_hits.map(h => h.clause_id) : [];
  const fails = [];
  if (q.plans) { const a = [...r.plans].sort().join(','), b = [...q.plans].sort().join(','); if (a !== b) fails.push(`plans ได้ [${a}] ต้องการ [${b}]`); }
  (q.covs || []).forEach(c => { if (!r.covs.includes(c)) fails.push(`cov ${c} ไม่ถูกจับ (ได้ [${r.covs}])`); });
  (q.topics || []).forEach(t => { if (!r.topics.includes(t)) fails.push(`topic ${t} ไม่ถูกจับ (ได้ [${r.topics}])`); });
  // events and factors decide the facts, so where a question lists them the router must find exactly those
  ['events', 'factors'].forEach(k => { if (q[k] && [...r[k]].sort().join() !== [...q[k]].sort().join()) fails.push(`${k} ได้ [${r[k]}] ต้องการ [${q[k]}]`); });
  (q.flags || []).forEach(f => { if (!flags.includes(f)) fails.push(`flag ${f} ไม่ขึ้น (ได้ [${flags}])`); });
  (q.noflags || []).forEach(f => { if (flags.includes(f)) fails.push(`flag ${f} ไม่ควรขึ้น`); });
  (q.qtype || []).forEach(t => { if (!(r.qtype || []).includes(t)) fails.push(`qtype ${t} ไม่ถูกจับ (ได้ [${r.qtype}])`); });
  if (q.oos) { const got = !r.oos ? 'none' : r.oos.partial ? 'partial' : 'full'; if (got !== q.oos) fails.push(`oos ได้ ${got} ต้องการ ${q.oos}`); }
  // offtopic: true only where the question says so; every other question must be recognised as being about insurance or cars
  if (!!r.offtopic !== !!q.offtopic) fails.push(q.offtopic ? 'ควรเป็นคำถามนอกเรื่อง (offtopic) แต่ไม่ใช่' : 'ถูกจับเป็นคำถามนอกเรื่อง (offtopic) กราฟจะไม่ทำงาน');
  if (q.clauses && !sent.some(h => q.clauses.some(id => same(h, id)))) fails.push(`ข้อที่ส่งให้ AI ไม่มี ${q.clauses.join('/')} (BM25 ได้ ${hits.join(', ') || '-'})`);
  return { q, r, flags, hits, fails, size: built ? JSON.stringify(built.ctx).length : 0 };
});

const tags = [...new Set(Q.map(q => q.tag))];
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '-';
const sum = tags.map(t => { const g = rows.filter(x => x.q.tag === t), ok = g.filter(x => !x.fails.length).length; return { t, ok, n: g.length }; });
const okAll = rows.filter(x => !x.fails.length).length;
const regress = rows.filter(x => x.fails.length && !x.q.target);

const lines = [`# ผลชุดทดสอบ E1 (${new Date().toISOString().slice(0, 10)})`, '', `ผ่าน ${okAll}/${rows.length} (${pct(okAll, rows.length)})`, '',
  '| กลุ่ม | ผ่าน |', '|---|---|', ...sum.map(x => `| ${x.t} | ${x.ok}/${x.n} (${pct(x.ok, x.n)}) |`), '',
  '| id | ผล | แผนที่จับได้ | flags | ปัญหา |', '|---|---|---|---|---|',
  ...rows.map(x => `| ${x.q.id} | ${x.fails.length ? 'ไม่ผ่าน' + (x.q.target ? ` (รอ ${x.q.target})` : '') : 'ผ่าน'} | ${x.r.plans.join(', ') || '-'} | ${x.flags.join(', ') || '-'} | ${x.fails.join('; ').replace(/\|/g, '/') || ''} |`)];
mkdirSync(new URL('../out/eval/', import.meta.url), { recursive: true });
writeFileSync(new URL('../out/eval/eval.md', import.meta.url), lines.join('\n') + '\n');

const show = args.includes('--fail') ? rows.filter(x => x.fails.length) : rows;
show.forEach(x => console.log(`${x.fails.length ? 'fail' : 'ok  '} ${x.q.id.padEnd(7)} ${x.q.q}\n    plans [${x.r.plans}] covs [${x.r.covs}] topics [${x.r.topics}] flags [${x.flags}] qtype [${x.r.qtype || []}]${x.fails.length ? '\n    - ' + x.fails.join('\n    - ') : ''}`));
console.log('\n' + sum.map(x => `${x.t.padEnd(13)} ${x.ok}/${x.n}`).join('\n'));
const sized = rows.filter(x => x.size), avgSize = Math.round(sized.reduce((a, x) => a + x.size, 0) / (sized.length || 1));
console.log(`ขนาด context เฉลี่ย ${avgSize.toLocaleString()} ตัวอักษร (${sized.length} คำถามที่ถึงขั้นค้น) · สูงสุด ${Math.max(0, ...sized.map(x => x.size)).toLocaleString()}`);
if (args.includes('--ablate')) {
  // each new retrieval step on its own: context size and how many labelled gold clauses are still sent
  const withGold = Q.filter(q => q.clauses);
  // clauses whose text is in the context (not only their id, which makes them citable)
  const withText = o => { const out = new Set(); JSON.stringify(o, (k, v) => { if (v && typeof v === 'object' && v.clause_id && v.text) out.add(v.clause_id); return v; }); return out; };
  const run = opt => { let size = 0, n = 0, gold = 0, goldText = 0; Q.forEach(q => { const r = R.route(q.q); if (r.offtopic || (r.oos && !r.oos.partial)) return;
    const b = CX.build(q.q, null, opt); size += JSON.stringify(b.ctx).length; n++;
    if (q.clauses && b.allowed.some(h => q.clauses.some(id => same(h, id)))) gold++;
    if (q.clauses && [...withText(b.ctx)].some(h => q.clauses.some(id => same(h, id)))) goldText++; }); return { avg: Math.round(size / n), gold, goldText }; };
  const base = { prune: false, paths: false, definitions: false, suggest: false, diff: false, rules: false };
  [['ก่อนปรับ (ทุกขั้นใหม่ปิด)', base], ['D1 ตัดกราฟย่อย', { ...base, prune: true }], ['D2 evidence path', { ...base, paths: true }],
    ['C4 คำนิยามที่ใช้', { ...base, definitions: true }], ['B1 node search', { ...base, suggest: true }], ['C3 diff แผน', { ...base, diff: true }],
    ['C1/C2 rules', { ...base, rules: true }], ['ทั้งหมด (ค่าที่ใช้จริง)', {}]]
    .forEach(([label, opt]) => { const x = run(opt); console.log(`  ${label.padEnd(26)} context เฉลี่ย ${String(x.avg).padStart(6)} ตัวอักษร · gold clause อ้างได้ ${x.gold}/${withGold.length} · ส่งพร้อมข้อความ ${x.goldText}/${withGold.length}`); });
}
console.log(`\nรวม ${okAll}/${rows.length} (${pct(okAll, rows.length)}) · ไม่ผ่านโดยไม่มี target (regression): ${regress.length} · รายงาน out/eval/eval.md`);
if (args.includes('--strict') && regress.length) process.exit(1);
