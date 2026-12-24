// Grades whole answers against ingest/eval/answers.json: questions with a gold answer written from the policy text.
//   node ingest/eval_answer.mjs [--strict] [--verbose]     no LLM call: tests the set and the grader themselves
// 1. every gold answer passes its own grading, and the same answer with one thing broken does not
// 2. where the gold and the page's rules disagree, or the evidence sent to Claude misses the gold clause (to look at, not a failure)
// Case: { id, group, turns: [{ q, facts?, a }], gold, must, must_not?, verdict?, cite, strength, official, refs? }
//   turns     the last one is graded; earlier ones carry a fixed answer, so a chat costs one call
//   must      { what, any: [regex] } or { what, num: ["1000บาท"] }: points without which the answer is wrong or incomplete
//   verdict   { all | own | third: pos|neg } or { plans: { p1: pos } }: the first firm statement decides
//   cite      groups of clause ids (* = any ending), one of each group must be cited
//   official  the document and PDF page on which the wording of the cited clauses was found
//   refs      other sources, where the policy wording alone does not settle the answer: { name, url?, says }
//   strength  official = policy form, law or OIC statement; medium = articles that agree but no official document; none = nothing to cite
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { D, CK, play } from './chat_replay.mjs';

export const cases = JSON.parse(fs.readFileSync(new URL('eval/answers.json', import.meta.url), 'utf8'));
const CITE = /\[\[\s*([a-z0-9_]+)\s*\]\]/gi;
const cited = t => [...new Set([...t.matchAll(CITE)].map(m => m[1]))];
const like = (id, pat) => pat.endsWith('*') ? id.startsWith(pat.slice(0, -1)) : id === pat;
const plain = t => t.replace(CITE, ' ').replace(/[*#|]/g, ' ').replace(/(\d),(?=\d{3})/g, '$1').replace(/\s+/g, ' ').trim();

// what the page would send for this conversation
export function evidence(c) {
  const runs = play(c.turns.map(t => ({ text: t.q, facts: t.facts })));
  return runs[runs.length - 1];
}
// -> { fails: [{ kind, what }], flags } ; no fails = the answer passes, only 'unclear' = a person has to read it
export function grade(c, text, x = evidence(c)) {
  const fails = [], t = plain(text), nums = new Set(CK.numbers(text).map(n => n.key)), ids = cited(text);
  const has = p => (p.num || []).some(k => nums.has(k)) || (p.any || []).some(r => new RegExp(r).test(t));
  c.must.forEach(p => { if (!has(p)) fails.push({ kind: 'must', what: p.what }); });
  (c.must_not || []).forEach(p => { if (has(p)) fails.push({ kind: 'must_not', what: p.what }); });
  // "ไม่คุ้มครอง เพราะจ่ายเฉพาะเมื่อชนกับรถ": the reason is read apart from the verdict
  const sure = a => CK.statements(a).filter(s => !s.cond && s.pos !== s.neg);
  const v = c.verdict || {}, apart = sure(text.replace(/\s*(เพราะ|เนื่องจาก)/g, '\n$1')), whole = sure(text);
  const first = (keep, want, what) => { const s = apart.find(keep) || whole.find(keep);
    if (!s) fails.push({ kind: 'unclear', what: `${what}: เครื่องอ่านไม่ออก ต้องให้คนอ่าน` });
    else if (!s[want]) fails.push({ kind: 'verdict', what: `${what}: ตอบกลับด้าน` }); };
  if (v.all) first(() => true, v.all, 'ผลคุ้มครอง');
  ['own', 'third'].forEach(side => { if (v[side]) first(s => s.side === side || s.side === null, v[side], side === 'own' ? 'รถเรา' : 'คู่กรณี'); });
  Object.entries(v.plans || {}).forEach(([p, want]) => first(s => s.plans.includes(p), want, p));
  c.cite.forEach(g => { if (!ids.some(k => g.some(p => like(k, p)))) fails.push({ kind: 'cite', what: 'ไม่ได้อ้าง ' + g.join(' หรือ ') }); });
  // the page's own checker, on the same answer
  const flags = CK.check({ text, ctx: x.b ? x.b.ctx : null, plans: x.plans, covs: x.covs, facts: x.facts, ok: new Set([...x.prior, ...(x.b ? x.b.allowed : [])]),
    asked: c.turns.map(y => y.q), prior: c.turns.slice(0, -1).map(y => y.a) }).flags;
  return { fails, flags };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), verbose = args.includes('--verbose');
  let bad = 0;
  const err = (id, m) => { bad++; console.log('ผิด', id, m); };
  const seen = new Set();
  cases.forEach(c => {
    if (seen.has(c.id)) err(c.id, 'id ซ้ำ'); seen.add(c.id);
    [...cited(c.gold), ...c.turns.flatMap(t => cited(t.a || ''))].forEach(k => { if (!D.clauses[k]) err(c.id, 'ไม่มีข้อ ' + k); });
    c.cite.flat().forEach(p => { if (!Object.keys(D.clauses).some(k => like(k, p))) err(c.id, 'cite ไม่ตรงกับข้อใดเลย ' + p); });
    if (c.turns.slice(0, -1).some(t => !t.a) || c.turns.at(-1).a) err(c.id, 'turns: ข้อก่อนหน้าต้องมี a ข้อสุดท้ายต้องไม่มี');
  });

  const rows = cases.map(c => { const x = evidence(c); return { c, x, g: grade(c, c.gold, x) }; });
  rows.forEach(({ c, g }) => g.fails.forEach(f => err(c.id, `เฉลยไม่ผ่านเกณฑ์ของตัวเอง [${f.kind}] ${f.what}`)));

  // one thing broken at a time: the grader has to notice
  const NUMBER = /(?<![\d,.])(\d{1,3}(?:,\d{3})+|\d+)(\s*(?:%|บาท|วัน|ปี))/;
  const A = '\u0001', B = '\u0002';
  const BREAK = {
    'กลับผลคุ้มครอง': ({ c }) => c.verdict ? c.gold.replace(/ไม่(คุ้มครอง|จ่าย|ได้รับความคุ้มครอง)/g, A + '$1').replace(/(?<!ความ|\u0001|ได้รับความ)(คุ้มครอง|จ่าย)/g, B + '$1').split(A).join('').split(B).join('ไม่') : null,
    'เปลี่ยนตัวเลข': ({ c }) => { const keys = c.must.flatMap(p => p.num || []); if (!keys.length) return null;
      return c.gold.replace(new RegExp(NUMBER, 'g'), (m, n, u) => keys.includes(+n.replace(/,/g, '') + u.trim()) ? (+n.replace(/,/g, '') * 3).toLocaleString('en-US') + u : m); },
    'ลบข้ออ้างอิง': ({ c }) => c.cite.length ? c.gold.replace(CITE, '') : null,
    'ตอบสั้นว่าไม่ทราบ': () => 'ขออภัยค่ะ ข้อมูลไม่พอที่จะตอบคำถามนี้'
  };
  const rate = Object.entries(BREAK).map(([name, make]) => {
    let n = 0, hit = 0;
    rows.forEach(r => { const a = make(r); if (!a || a === r.c.gold) return; n++;
      if (grade(r.c, a, r.x).fails.length) hit++; else { err(r.c.id, 'จับไม่ได้: ' + name); if (verbose) console.log('   ', a); } });
    return `${name} ${hit}/${n}`;
  });

  const rules = rows.filter(r => r.g.flags.some(f => f.level === 'high')), missing = rows.filter(({ c, x }) => x.b && c.cite.some(g => ![...x.b.allowed].some(k => g.some(p => like(k, p)))));
  console.log(`เฉลย ${rows.length} ข้อ ผ่านเกณฑ์ของตัวเอง ${rows.filter(r => !r.g.fails.length).length} · เฉลยที่จงใจทำให้ผิดแล้วจับได้: ${rate.join(' · ')}`);
  console.log(`\nเฉลยที่ไม่ตรงกับระบบตอนนี้ ${rules.length} ข้อ`);
  rules.forEach(({ c, g }) => console.log(' ', c.id, g.flags.filter(f => f.level === 'high').map(f => `${f.kind} ${f.about} (${f.note})`).join(' | ')));
  console.log(`\nข้อที่ระบบยังไม่ได้ส่งเงื่อนไขของเฉลยให้ Claude ${missing.length} ข้อ`);
  missing.forEach(({ c, x }) => console.log(' ', c.id, c.cite.map(g => g.join('/')).join(' + '), '| เข้าใจว่า', x.plans.join(',') || 'ทุกแผน', x.covs.join(',') || '-', Object.keys(x.facts || {}).join(',')));
  if (verbose) rows.forEach(({ c, x }) => console.log(c.id, '|', x.plans.join(','), '|', x.covs.join(','), '|', JSON.stringify(x.facts), '|', JSON.stringify(x.outcomes), x.retrieve ? '' : 'ไม่ค้น'));
  if (args.includes('--strict') && bad) process.exitCode = 1;
}
