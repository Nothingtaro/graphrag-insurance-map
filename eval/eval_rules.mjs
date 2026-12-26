// M3: runs the page's own rule evaluator (public/js/rules.js) on eval/cases/scenarios.json.
//   node eval/eval_rules.mjs            table + summary, writes out/eval/eval_rules.md
//   node eval/eval_rules.mjs --fail     list only the failing scenarios
//   node eval/eval_rules.mjs --strict   exit 1 if a scenario without `target` fails (regression guard)
// A scenario with `q` also runs the router (public/js/route.js) + factsFrom on it: the facts derived must include the scenario's.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const js = new URL('../public/js/', import.meta.url);
const D = new Function(readFileSync(new URL('data.js', js), 'utf8') + ';return DATA')();
const R = new Function(readFileSync(new URL('route.js', js), 'utf8') + ';return makeRouter')()(D);
const RL = new Function(readFileSync(new URL('rules.js', js), 'utf8') + ';return makeRules')()(D);
const S = JSON.parse(readFileSync(new URL('cases/scenarios.json', import.meta.url), 'utf8')).scenarios;

// the set itself must be valid before anything is scored
const known = id => Object.keys(D.clauses).some(k => k === id || k.startsWith(id + '_p'));
const facts = new Set((D.facts || []).map(f => f.id));
const ids = new Set();
const bad = S.flatMap(s => [
  ...(ids.has(s.id) ? [`${s.id}: id ซ้ำ`] : (ids.add(s.id), [])),
  ...(!D.grants[s.plan] || !D.grants[s.plan][s.cov] ? [`${s.id}: ไม่มีช่อง ${s.plan} × ${s.cov}`] : []),
  ...(s.clauses || []).filter(id => !known(id)).map(id => `${s.id}: ไม่มี clause ${id}`),
  ...Object.keys(s.facts || {}).filter(f => !facts.has(f)).map(f => `${s.id}: ไม่มี fact ${f}`),
  ...(s.expect.missing_includes || []).filter(f => !facts.has(f)).map(f => `${s.id}: ไม่มี fact ${f}`),
  ...(s.expect.applied_includes || []).filter(d => !D.details[d]).map(d => `${s.id}: ไม่มี detail ${d}`)
]);
if (bad.length) { console.error(bad.join('\n')); process.exit(2); }

const args = process.argv.slice(2);
const rows = S.map(s => {
  const r = RL.evaluate({ plan: s.plan, cov: s.cov, facts: s.facts });
  const e = s.expect, fails = [];
  if (r.outcome !== e.outcome) fails.push(`ผล ${r.outcome} ต้องการ ${e.outcome}`);
  const ded = r.deductibles.filter(d => d.status === 'applies').reduce((a, d) => a + d.amount, 0);
  if (e.deductible !== undefined && ded !== e.deductible) fails.push(`ส่วนแรก ${ded} ต้องการ ${e.deductible}`);
  const cleared = r.cleared.reduce((a, d) => a + d.amount, 0);
  if (e.cleared !== undefined && cleared !== e.cleared) fails.push(`ส่วนแรกที่ไม่ต้องจ่าย ${cleared} ต้องการ ${e.cleared}`);
  const miss = r.missing.map(m => m.id);
  (e.missing_includes || []).forEach(f => { if (!miss.includes(f)) fails.push(`ไม่ถามกลับ ${f} (ถาม [${miss}])`); });
  if (e.cases && JSON.stringify(RL.cases(r)) !== JSON.stringify(e.cases)) fails.push(`ผลแยกกรณีไม่ตรง: ${RL.cases(r).join(' | ')}`);
  (e.applied_includes || []).forEach(d => { if (!r.applied.includes(d)) fails.push(`${d} ไม่ทำงาน (applied [${r.applied}])`); });
  let derived = null;
  if (s.q) {
    derived = RL.factsFrom(R.route(s.q), s.q);
    Object.entries(s.facts).forEach(([f, v]) => { if (derived[f] !== v) fails.push(`จากคำถามได้ ${f}=${derived[f]} ต้องการ ${v}`); });
  }
  return { s, r, ded, miss, derived, fails };
});

const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '-';
const ok = rows.filter(x => !x.fails.length).length;
const regress = rows.filter(x => x.fails.length && !x.s.target);
const tags = [...new Set(S.map(s => s.id.split('-')[0]))];
const sum = tags.map(t => { const g = rows.filter(x => x.s.id.split('-')[0] === t); return { t, ok: g.filter(x => !x.fails.length).length, n: g.length }; });
const withQ = rows.filter(x => x.s.q), qOk = withQ.filter(x => !x.fails.some(f => f.startsWith('จากคำถาม'))).length;
const facts1 = o => Object.entries(o || {}).map(([k, v]) => v ? k : '!' + k).join(' ');

const lines = [`# ผลชุดทดสอบ M3: ตัวประเมินเงื่อนไข (${new Date().toISOString().slice(0, 10)})`, '',
  `ผ่าน ${ok}/${rows.length} (${pct(ok, rows.length)}) · ข้อเท็จจริงจากคำถาม (router + factsFrom) ถูก ${qOk}/${withQ.length}`, '',
  `rule ในกราฟ: ${Object.values(D.details).filter(d => d.rule).length} detail · facts ${D.facts.length}`, '',
  '| กลุ่ม | ผ่าน |', '|---|---|', ...sum.map(x => `| ${x.t} | ${x.ok}/${x.n} |`), '',
  '| id | ช่อง | facts | ผล | ส่วนแรก | ถามกลับ | สถานะ | ปัญหา |', '|---|---|---|---|---|---|---|---|',
  ...rows.map(x => `| ${x.s.id} | ${x.s.plan}/${x.s.cov} | ${facts1(x.s.facts)} | ${x.r.outcome} | ${x.ded || ''} | ${x.miss.join(' ')} | ${x.fails.length ? 'ไม่ผ่าน' + (x.s.target ? ' (รอ: ' + x.s.target + ')' : '') : 'ผ่าน'} | ${x.fails.join('; ').replace(/\|/g, '/')} |`)];
mkdirSync(new URL('../out/eval/', import.meta.url), { recursive: true });
writeFileSync(new URL('../out/eval/eval_rules.md', import.meta.url), lines.join('\n') + '\n');

const show = args.includes('--fail') ? rows.filter(x => x.fails.length) : rows;
show.forEach(x => console.log(`${x.fails.length ? 'fail' : 'ok  '} ${x.s.id.padEnd(9)} ${(x.s.plan + '/' + x.s.cov).padEnd(10)} ${x.r.outcome.padEnd(24)} ${String(x.ded || '').padEnd(5)} ` +
  `[${facts1(x.s.facts)}]${x.miss.length ? ' ถาม: ' + x.miss.join(',') : ''}${x.s.target ? ' (target)' : ''}` +
  (x.fails.length ? '\n    - ' + x.fails.join('\n    - ') : '')));
console.log('\n' + sum.map(x => `${x.t.padEnd(7)} ${x.ok}/${x.n}`).join('\n'));
console.log(`\nรวม ${ok}/${rows.length} (${pct(ok, rows.length)}) · อ่านข้อเท็จจริงจากคำถามถูก ${qOk}/${withQ.length} · ไม่ผ่านโดยไม่มี target (regression): ${regress.length} · รายงาน out/eval/eval_rules.md`);
if (args.includes('--strict') && regress.length) process.exit(1);
