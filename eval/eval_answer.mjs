// Grades whole answers against eval/cases/answers.json: questions with a gold answer written from the policy text.
//   node eval/eval_answer.mjs [--strict] [--verbose]     no LLM call: tests the set and the grader themselves
//   node --env-file=.env eval/eval_answer.mjs --run [--model id] [--only id,id]     PAID: Claude answers, then grading
//   node eval/eval_answer.mjs --run --dry                what --run would send, without calling Claude
//   node eval/eval_answer.mjs --grade <file>             grades saved answers again, without calling Claude
// 1. every gold answer passes its own grading, and the same answer with one thing broken does not
//    also: the evidence sent for each question holds every clause text exactly once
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
import { fileURLToPath, pathToFileURL } from 'node:url';
import { D, CK, PR, NX, play } from './chat_replay.mjs';

export const cases = JSON.parse(fs.readFileSync(new URL('cases/answers.json', import.meta.url), 'utf8'));
const CITE = /\[\[\s*([a-z0-9_]+)\s*\]\]/gi;
const cited = t => [...new Set([...t.matchAll(CITE)].map(m => m[1]))];
const like = (id, pat) => pat.endsWith('*') ? id.startsWith(pat.slice(0, -1)) : id === pat;
// symbols the prompt asks Claude not to use
const SYMBOLS = /[→←↔·—•…]|\p{Extended_Pictographic}/u;
const plain = t => t.replace(CITE, ' ').replace(/[*#|]/g, ' ').replace(/(\d),(?=\d{3})/g, '$1').replace(/\s+/g, ' ').trim();

// what the page would send for this conversation
export function evidence(c) {
  const runs = play(c.turns.map(t => ({ text: t.q, facts: t.facts })));
  return runs[runs.length - 1];
}
const grams = s => { const t = s.replace(/\s+/g, ''); return new Set(Array.from({ length: Math.max(0, t.length - 2) }, (_, i) => t.slice(i, i + 3))); };
// -> { fails: [{ kind, what }], flags } ; no fails = the answer passes, only 'unclear' = a person has to read it
export function grade(c, text, x = evidence(c)) {
  text = PR.tidy(PR.cutNext(text));   // as the page does before it shows or checks an answer
  const fails = [], t = plain(text), nums = new Set(CK.numbers(text).map(n => n.key)), ids = cited(text);
  const has = p => (p.num || []).some(k => nums.has(k)) || (p.any || []).some(r => new RegExp(r).test(t));
  c.must.forEach(p => { if (!has(p)) fails.push({ kind: 'must', what: p.what }); });
  (c.must_not || []).forEach(p => { if (has(p)) fails.push({ kind: 'must_not', what: p.what }); });
  // "ไม่คุ้มครอง เพราะจ่ายเฉพาะเมื่อชนกับรถ": the reason is read apart from the verdict
  // "ถ้าชนเสาเองโดยไม่มีคู่กรณี ประเภท 1 คุ้มครอง" repeats the question; it is not a condition of its own
  const asked = grams(c.turns.map(x => x.q).join(' '));
  const read = text.replace(/(^|\n|\s)(?:ถ้า|หาก)([^\s\[]{6,80})(?=\s)/g, (m, sp, s) => { const g = [...grams(s)]; return g.filter(k => asked.has(k)).length >= 0.6 * g.length ? sp + 'กรณี' + s : m; });
  const sure = a => CK.statements(a).filter(s => !s.cond && s.pos !== s.neg);
  const v = c.verdict || {}, apart = sure(read.replace(/\s*(เพราะ|เนื่องจาก)/g, '\n$1')), whole = sure(read);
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
  // a sentence can hold every word asked for and still say the opposite, or leave a number without its unit
  flags.filter(f => ['reversed', 'no_unit'].includes(f.kind)).forEach(f => fails.push({ kind: f.kind, what: `${f.about}: ${f.note}` }));
  return { fails, flags };
}

// the messages the page would send for the last turn: earlier turns as typed and answered, then rules + data + question
export function messages(c, x = evidence(c)) {
  let past = c.turns.slice(0, -1).flatMap(t => [{ role: 'user', content: t.q }, { role: 'assistant', content: t.a }]).slice(-7);
  while (past.length && past[0].role !== 'user') past = past.slice(1);
  return [...past, { role: 'user', content: x.message }];
}

// ---------- --run / --grade: answers Claude writes ----------
const OUT = new URL('../out/eval/', import.meta.url), RAW = new URL('../out/answers/', import.meta.url);
// USD per million tokens [input, output], prompts up to 100K tokens
const PRICE = { 'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20] };

async function run(list, model) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic(), effort = process.env.GRAPHRAG_EFFORT || 'medium', got = [], todo = [...list];
  // the same request as server.mjs, four at a time
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let c; (c = todo.shift());) {
      const row = { id: c.id };
      try {
        const m = await client.messages.stream({ model, max_tokens: 16000, output_config: { effort }, messages: messages(c) }).finalMessage();
        Object.assign(row, { text: m.content.filter(b => b.type === 'text').map(b => b.text).join(''), stop: m.stop_reason, model: m.model,
          usage: { input: m.usage.input_tokens, output: m.usage.output_tokens } });
      } catch (e) { row.error = `${e.status || ''} ${e.name || 'Error'}`.trim(); }
      got.push(row);
      process.stdout.write(row.error ? 'x' : '.');
    }
  }));
  console.log('');
  return { at: new Date().toISOString(), model, effort, answers: list.map(c => got.find(g => g.id === c.id)) };
}

function report(saved) {
  const rows = saved.answers.map(a => { const c = cases.find(k => k.id === a.id); return c && { a, c, g: a.error ? null : grade(c, a.text) }; }).filter(Boolean);
  const kind = r => !r.g ? 'error' : !r.g.fails.length ? 'pass' : r.g.fails.every(f => f.kind === 'unclear') ? 'unclear' : 'fail';
  const n = k => rows.filter(r => kind(r) === k).length;
  const sum = k => rows.reduce((s, r) => s + ((r.a.usage || {})[k] || 0), 0), price = PRICE[saved.model];
  const cost = price ? ` · ประมาณ $${((sum('input') * price[0] + sum('output') * price[1]) / 1e6).toFixed(3)}` : '';
  const said = r => PR.cutNext(r.a.text || '');
  const hard = rows.filter(r => PR.formal(said(r)).length), marked = rows.filter(r => SYMBOLS.test(said(r)));
  // the follow-up questions Claude wrote, and the ones the page would show under the answer
  const offers = rows.filter(r => r.g).map(r => { const x = evidence(r.c), lines = PR.nextLines(r.a.text); return { r, lines, shown: x.m ? NX.pick(lines, x.m.next, r.c.turns.map(t => t.q)) : [] }; });
  const total = k => offers.reduce((s, o) => s + o[k].length, 0);
  const high = r => r.g ? r.g.flags.filter(f => f.level === 'high') : [];
  const L = [`# คำตอบของ Claude เทียบกับเฉลย (${saved.at.slice(0, 10)})`, '',
    `โมเดล ${saved.model} · effort ${saved.effort} · ผ่าน ${n('pass')}/${rows.length} · ไม่ผ่าน ${n('fail')} · ต้องให้คนอ่าน ${n('unclear')} · เรียกไม่สำเร็จ ${n('error')}`,
    `token เข้า ${sum('input').toLocaleString('en-US')} ออก ${sum('output').toLocaleString('en-US')}${cost}`, '',
    `คำตอบที่ยังมีคำทางการจากกรมธรรม์ ${hard.length} ข้อ${hard.length ? ': ' + hard.map(r => `${r.c.id} (${PR.formal(said(r)).join(', ')})`).join(' · ') : ''}`, '',
    `คำตอบที่มีลูกศร จุดคั่น ขีดยาว หรืออีโมจิ ${marked.length} ข้อ${marked.length ? ': ' + marked.map(r => r.c.id).join(', ') : ''}`, '',
    `คำถามต่อเนื่องที่ Claude เขียน ${total('lines')} ข้อ หน้าเว็บค้นเจอคำตอบและแสดง ${total('shown')} ข้อ คำตอบที่มีคำถามให้กดต่อ ${offers.filter(o => o.shown.length).length}/${offers.length}`, '',
    '| กลุ่ม | ผ่าน |', '|---|---|',
    ...[...new Set(rows.map(r => r.c.group))].map(g => { const of = rows.filter(r => r.c.group === g); return `| ${g} | ${of.filter(r => kind(r) === 'pass').length}/${of.length} |`; })];
  rows.filter(r => kind(r) !== 'pass' || r.a.stop !== 'end_turn').forEach(({ a, c, g }) => {
    L.push('', `## ${c.id}`, '', `ถาม: ${c.turns.map(t => t.q).join(' แล้วถามต่อว่า ')}`, '');
    if (a.error) L.push(`เรียกไม่สำเร็จ: ${a.error}`);
    else L.push(...g.fails.map(f => `- [${f.kind}] ${f.what}`), ...(a.stop === 'end_turn' ? [] : [`- [stop] ${a.stop}`]), '', `Claude: ${PR.cutNext(a.text)}`);
    L.push('', `เฉลย: ${c.gold}`);
  });
  const flagged = rows.filter(r => high(r).length);
  L.push('', `## ตัวตรวจของหน้าเว็บเตือน ${flagged.length} ข้อ`, '', ...flagged.map(r => `- ${r.c.id} (${kind(r)}): ${high(r).map(f => `${f.kind} ${f.about}`).join(' | ')}`));
  L.push('', '## คำถามต่อเนื่อง', '', ...offers.map(o => `- ${o.r.c.id}: ${o.lines.map(q => o.shown.includes(q) ? q : q + ' (ไม่แสดง)').join(' | ') || 'ไม่มี'}`));
  return { text: L.join('\n') + '\n', head: L.slice(2, 12).filter(Boolean).join('\n') };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href, args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
if (isMain && (args.includes('--run') || args.includes('--grade'))) {
  const only = opt('--only'), list = cases.filter(c => !only || only.split(',').includes(c.id));
  const model = opt('--model') || process.env.GRAPHRAG_MODEL || 'claude-haiku-5-5';
  const local = list.filter(c => !evidence(c).message);
  if (local.length) throw new Error('หน้าเว็บตอบเองโดยไม่เรียก Claude: ' + local.map(c => c.id).join(', '));
  if (args.includes('--dry')) {
    const chars = list.map(c => messages(c).reduce((s, m) => s + m.content.length, 0));
    console.log(`จะส่ง ${list.length} ข้อ ให้ ${model} · รวม ${chars.reduce((a, b) => a + b, 0).toLocaleString('en-US')} ตัวอักษร · ยาวสุด ${Math.max(...chars).toLocaleString('en-US')} · ยังไม่ได้เรียก Claude`);
  } else {
    [OUT, RAW].forEach(d => fs.mkdirSync(d, { recursive: true }));
    let saved;
    if (args.includes('--grade')) saved = JSON.parse(fs.readFileSync(opt('--grade'), 'utf8'));
    else {
      saved = await run(list, model);
      const f = new URL(`answers_${saved.at.replace(/[:.]/g, '-')}.json`, RAW);
      fs.writeFileSync(f, JSON.stringify(saved, null, 1));
      console.log('คำตอบดิบ', fileURLToPath(f));
    }
    const r = report(saved);
    fs.writeFileSync(new URL('eval_answer.md', OUT), r.text);
    console.log(r.head + '\nเขียน out/eval/eval_answer.md');
  }
} else if (isMain) {
  const verbose = args.includes('--verbose');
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

  // the evidence holds each clause text once, and a clause shown by name only has its text elsewhere in it (context.js sendOnce)
  rows.forEach(({ c, x }) => { if (!x.b) return;
    const full = [], named = [];
    JSON.stringify(x.b.ctx, (k, v) => { if (v && v.clause_id && v.ref) (v.text ? full : named).push(v.clause_id); return v; });
    if (new Set(full).size !== full.length) err(c.id, 'ส่งข้อความของข้อเดียวกันซ้ำ');
    named.filter(k => !full.includes(k)).forEach(k => err(c.id, 'ส่งแต่ชื่อข้อ ไม่มีข้อความ ' + k)); });

  // one thing broken at a time: the grader has to notice
  const NUMBER = /(?<![\d,.])(\d{1,3}(?:,\d{3})+|\d+)(\s*(?:%|บาท|วัน|ปี))/;
  const A = '\u0001', B = '\u0002';
  const BREAK = {
    'กลับผลคุ้มครอง': ({ c }) => c.verdict ? c.gold.replace(/ไม่(คุ้มครอง|จ่าย|ได้รับความคุ้มครอง)/g, A + '$1').replace(/(?<!ความ|\u0001|ได้รับความ)(คุ้มครอง|จ่าย)/g, B + '$1').split(A).join('').split(B).join('ไม่') : null,
    'เปลี่ยนตัวเลข': ({ c }) => { const keys = c.must.flatMap(p => p.num || []); if (!keys.length) return null;
      return c.gold.replace(new RegExp(NUMBER, 'g'), (m, n, u) => keys.includes(+n.replace(/,/g, '') + u.trim()) ? (+n.replace(/,/g, '') * 3).toLocaleString('en-US') + u : m); },
    'ลบข้ออ้างอิง': ({ c }) => c.cite.length ? c.gold.replace(CITE, '') : null,
    'กลับด้านความประมาท': ({ c }) => { const a = c.gold.replace(/ไม่(?:ใช่|ได้เกิดจาก)ความประมาท/g, A).replace(/ถ้าเราเป็นฝ่ายผิด/g, 'ถ้าเราไม่ได้เป็นฝ่ายผิด').split(A).join('เกิดจากความประมาท');
      return a !== c.gold && /ถ้า/.test(c.gold) && c.group === 'depends' ? a : null; },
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
