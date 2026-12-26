// Tests the answer checker (public/js/check.js) on real answers written by Claude. No LLM call.
//   node eval/eval_check.mjs [--strict] [--verbose]     cases: eval/cases/check.json
// 1. the answers as they were written: does it flag what a person found wrong, and stay quiet on the rest?
// 2. the same answers with one thing broken on purpose (a number, the policy edition, the conclusion ...): is it noticed?
import fs from 'node:fs';
import { D, CK, play } from './chat_replay.mjs';

const args = process.argv.slice(2);
const chats = JSON.parse(fs.readFileSync(new URL('cases/check.json', import.meta.url), 'utf8'));
const cases = chats.flatMap(ch => {
  const runs = play(ch.turns.map(t => ({ text: t.q, facts: t.facts })));
  return ch.turns.map((t, i) => {
    const x = runs[i], ok = new Set([...x.prior, ...(x.b ? x.b.allowed : [])]);
    return { id: `${ch.id}${i + 1}`, ...t, x, run: (a, anyClause) => CK.check({ text: a, ctx: x.b ? x.b.ctx : null, plans: x.plans, covs: x.covs, facts: x.facts, ok: anyClause ? null : ok,
      asked: ch.turns.slice(0, i + 1).map(y => y.q), prior: ch.turns.slice(0, i).map(y => y.a) }) };
  });
});

let miss = 0, extra = 0;
console.log('--- คำตอบจริง ' + cases.length + ' ข้อ');
cases.forEach(c => {
  const got = c.run(c.a).flags, kinds = [...new Set(got.map(f => f.kind))], want = c.expect || [];
  const m = want.filter(k => !kinds.includes(k)), e = kinds.filter(k => !want.includes(k) && !(c.allow || []).includes(k));
  miss += m.length; extra += e.length ? 1 : 0;
  if (m.length || e.length || args.includes('--verbose')) console.log(c.id, m.length ? 'พลาด: ' + m : '', e.length ? 'เกิน: ' + e : '', got.map(f => `\n    [${f.level}] ${f.kind} ${f.about} · ${f.note}`).join(''));
});
console.log(`พบปัญหาที่คนพบ ${cases.reduce((n, c) => n + (c.expect || []).length, 0) - miss}/${cases.reduce((n, c) => n + (c.expect || []).length, 0)} · เตือนเกิน ${extra}/${cases.length} คำตอบ`);

// one thing broken at a time, in the answers that had nothing wrong
const swap = (a, from, to) => a.split('[[' + from + ']]').join('[[' + to + ']]');
const cites = a => [...new Set([...a.matchAll(/\[\[([a-z0-9_]+)\]\]/g)].map(m => m[1]))];
const NUMBER = /(?<![\d,.])(\d{1,3}(?:,\d{3})+|\d+)(\s*(?:%|บาท|วัน|เดือน|ปี))/g;
const BREAK = {
  'เปลี่ยนตัวเลข': { kinds: ['number', 'number_source', 'deductible'], make: c => [...c.a.matchAll(NUMBER)].map(m => {
    const v = +m[1].replace(/,/g, ''), w = m[2].includes('%') && v > 50 ? v - 15 : v * 2;
    return c.a.slice(0, m.index) + w.toLocaleString('en-US') + m[2] + c.a.slice(m.index + m[0].length); }) },
  'สลับฉบับกรมธรรม์': { kinds: ['edition'], loose: true, make: c => cites(c.a).flatMap(k => {
    const to = k.startsWith('ev') ? k.replace(/^ev/, 't') : /^t[123]_/.test(k) ? k.replace(/^t/, 'ev') : null;
    return to && D.clauses[to] && c.x.plans.length ? [swap(c.a, k, to)] : []; }) },
  'กลับผลคุ้มครอง': { kinds: ['outcome'], make: c => { if (!c.x.covs.length) return [];
    const t = '\u0001', a = c.a.replace(/ไม่ได้รับความคุ้มครอง/g, t).replace(/ไม่คุ้มครอง/g, t + t).replace(/(?<!ความ)คุ้มครอง/g, 'ไม่คุ้มครอง').split(t + t).join('คุ้มครอง').split(t).join('ได้รับความคุ้มครอง');
    return a !== c.a ? [a] : []; } },
  // the two sides of the driver's fault swapped, in answers that state both
  'กลับด้านความประมาท': { kinds: ['reversed'], make: c => /(?:ถ้า|หาก)[^\n]{0,20}ไม่ได้ประมาท/.test(c.a) && /(?:ถ้า|หาก)คนขับรถเราประมาท/.test(c.a)
    ? [c.a.replace(/ไม่ได้ประมาท/g, '\u0001').replace(/((?:ถ้า|หาก)คนขับรถเรา)ประมาท/g, '$1ไม่ได้ประมาท').split('\u0001').join('ประมาท')] : [] },
  'อ้างข้อที่ไม่มีจริง': { kinds: ['cite_unknown'], make: c => cites(c.a).slice(0, 1).map(k => swap(c.a, k, c.a.length % 2 ? 't1_zz_99' : 'constructor')) },   // the second is a name every object has
  'อ้างข้อที่มีแต่หัวเรื่อง': { kinds: ['cite_empty'], loose: true, make: c => cites(c.a).slice(0, 1).map(k => swap(c.a, k, 'ev1_s4_2')) },
  'ลบข้ออ้างอิงทั้งหมด': { kinds: ['no_cite'], make: c => c.x.covs.length ? [c.a.replace(/\s*\[\[[a-z0-9_]+\]\]/g, '')] : [] }
};
console.log('\n--- จงใจทำให้ผิดทีละจุด');
const clean = cases.filter(c => !(c.expect || []).length), rate = {};
Object.entries(BREAK).forEach(([name, b]) => {
  let n = 0, hit = 0;
  clean.forEach(c => b.make(c).forEach(a => { n++;
    const got = c.run(a, b.loose).flags.some(f => b.kinds.includes(f.kind));
    if (got) hit++; else if (args.includes('--verbose')) console.log('  ไม่พบ', name, c.id, a.split('').findIndex((ch, i) => ch !== c.a[i]) >= 0 ? '…' + a.slice(Math.max(0, a.split('').findIndex((ch, i) => ch !== c.a[i]) - 50), a.split('').findIndex((ch, i) => ch !== c.a[i]) + 40).replace(/\n/g, ' ') : ''); }));
  rate[name] = hit / n;
  console.log(`${name}: พบ ${hit}/${n}`);
});

// everyday wording is read the same way as the policy's: whose damage, paid or not
const PLAIN = [['เคลมไม่ได้ค่ะ', null, 'neg'], ['ประกันชั้น 3 จ่ายค่าซ่อมรถพ่อไม่ได้ค่ะ', null, 'neg'], ['ซ่อมรถคุณไม่ได้ค่ะ', 'own', 'neg'], ['ประเภท 2+ ซ่อมรถคุณไม่ได้ เพราะชนเสาเอง', 'own', 'neg'],
  ['ประกันจ่ายค่าซ่อมรถคุณ แต่บอกจำนวนเงินไม่ได้ค่ะ', 'own', 'pos'], ['ประกันจ่ายให้คู่กรณี ตัวเลขบอกไม่ได้ค่ะ', 'third', 'pos'], ['เคลมไม่ได้เพราะรถไม่ได้ชนกับรถ', null, 'neg'], ['เคลมค่าซ่อมกันชนหน้ากับไฟหน้าได้ค่ะ', null, 'pos'], ['ประกันซ่อมรถคุณให้ค่ะ', 'own', 'pos'],
  ['ประกันไม่ซ่อมให้ค่ะ', null, 'neg'], ['ประกันจ่ายค่าซ่อมรถของคู่กรณีให้ค่ะ', 'third', 'pos'], ['ได้ค่ะ ประกันจ่ายค่าซ่อมรถอีกฝ่ายให้', 'third', 'pos'], ['ประกันจ่ายค่าซ่อมรถคุณ แล้วซ่อมรถคู่กรณีให้ด้วย', 'own', 'pos']];
const misread = PLAIN.filter(([t, side, way]) => { const r = CK.statements(t).find(x => x.pos !== x.neg); return !r || !r[way] || r.side !== side; });
console.log(`\n--- ภาษาพูด: อ่านถูก ${PLAIN.length - misread.length}/${PLAIN.length}` + misread.map(x => '\n  อ่านผิด ' + x[0]).join(''));
if (args.includes('--strict') && (miss || extra || misread.length)) process.exitCode = 1;
