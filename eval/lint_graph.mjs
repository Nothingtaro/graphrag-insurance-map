// E1: semantic lint of the coverage graph in public/js/data.js.
//   node eval/lint_graph.mjs            grouped summary on stdout, full report -> out/reports/lint.md
//   node eval/lint_graph.mjs --strict   same, and exit 1 when any finding is an error
//   node eval/lint_graph.mjs --json     findings as JSON on stdout (the report file is still written)
//   node eval/lint_graph.mjs --data <file>   lint another data.js (a test fixture); the report is then not written
// build_data.py already checks that every referenced id, clause and phrase exists. This checks what the references
// MEAN: a "not covered" cell that still carries a deductible, an exception that points at something that is not an
// exclusion, a detail citing another document than its plan, the same template meaning different things in different
// plans, synonyms that make the router pick the wrong node, definitions that cannot be found, and (once ingest/knowledge/rules.py
// fills them) rules that use unknown facts or effects that do not fit the detail.
// Severity: error = the graph says something the policy text contradicts (or C1 would compute a wrong outcome);
// warn = probably wrong or inconsistent, a person should look; info = known gap or design choice, listed for review.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const args = process.argv.slice(2);
const DATA_ARG = args.includes('--data') ? args[args.indexOf('--data') + 1] : null;
const D = new Function(readFileSync(DATA_ARG || new URL('../public/js/data.js', import.meta.url), 'utf8') + ';return DATA')();
const STRICT = args.includes('--strict'), JSON_OUT = args.includes('--json');

// ---------- the checks: id -> default severity and a one-line Thai title (used for grouping in the report) ----------
const CHECKS = {
  grant_n_payload: ['error', 'ช่องสถานะ N (ไม่คุ้มครอง) แต่ยังมีส่วนแรก วงเงิน หรือสิทธิประโยชน์'],
  grant_n_rules: ['warn', 'ช่องสถานะ N แต่มีข้อยกเว้นหรือเงื่อนไข (ไม่มีผลเพราะไม่คุ้มครองอยู่แล้ว)'],
  grant_n_no_why: ['warn', 'ช่องสถานะ N ไม่มี detail ชนิด why บอกเหตุผล'],
  grant_no_clause: ['error', 'ช่อง C/K ไม่มีข้อในกรมธรรม์รองรับ'],
  grant_why_in_cover: ['warn', 'ช่องที่คุ้มครองมี detail ชนิด why (เหตุผลที่ไม่คุ้มครอง)'],
  grant_k_no_condition: ['warn', 'ช่อง K (คุ้มครองแบบมีเงื่อนไข) ไม่มีเงื่อนไข ส่วนแรก หรือข้อยกเว้นเลย'],
  grant_status_sum: ['error', 'สถานะของช่องขัดกับข้อความสรุป (sum)'],
  question_verdict: ['error', 'คำตอบของคำถามตัวอย่างขัดกับสถานะของช่องที่อ้าง'],
  exc_target_kind: ['error', 'exceptionOf ชี้ไปที่ detail ที่ไม่ใช่ข้อยกเว้น (excl)'],
  exc_self_kind: ['warn', 'detail ที่มี exceptionOf ไม่ใช่ชนิด exc หรือ exc ไม่มี exceptionOf'],
  exc_cross_doc: ['error', 'ข้อยกเว้นของข้อยกเว้นชี้ไปที่ detail ของเอกสารอื่น'],
  exc_not_together: ['error', 'ข้อยกเว้นของข้อยกเว้นไม่เคยอยู่ช่องเดียวกับข้อยกเว้นที่มันยกเลิก'],
  exc_orphan_cell: ['warn', 'ข้อยกเว้นของข้อยกเว้นอยู่ในช่องที่ไม่มีข้อยกเว้นที่มันยกเลิก'],
  exc_missing_in_cell: ['info', 'ช่องมีข้อยกเว้น แต่ไม่มีข้อยกเว้นของข้อยกเว้นที่แผนเดียวกันใช้ในช่องอื่น'],
  exc_scope: ['warn', 'ขอบเขตของข้อยกเว้นของข้อยกเว้นไม่ตรงกับ exceptionOf (ยกเลิกหลายข้อแต่ชี้ได้ข้อเดียว หรือยกเลิกแค่บางส่วนของเป้าหมาย)'],
  desc_ref_missing: ['warn', 'คำอธิบายอ้าง detail อื่น (เช่น "ยกเลิกได้ด้วย xod_") แต่ช่องนั้นไม่มี detail นั้น'],
  doc_mismatch: ['error', 'detail หรือช่องอ้างข้อจากเอกสารที่ไม่ใช่เอกสารของแผน'],
  tpl_kind: ['error', 'template เดียวกันแต่ kind ต่างกันระหว่างแผน'],
  tpl_exc: ['error', 'template เดียวกันแต่ exceptionOf ชี้ไปคนละ template'],
  tpl_drift: ['warn', 'template เดียวกัน ถ้อยคำในเล่มเหมือนกัน แต่คำอธิบายต่างกัน (wording drift)'],
  tpl_cell_asym: ['info', 'template เดียวกันอยู่คนละช่องในแต่ละแผน (diff ระหว่างแผนจะเห็นความต่างที่ไม่มีจริง)'],
  excl_sibling_gap: ['warn', 'ข้อยกเว้นจากข้อเดียวกันอยู่ในช่องหนึ่งแต่ขาดในอีกช่องของแผนเดียวกัน'],
  interp_no_status: ['warn', 'node เป็นการตีความ (interp) แต่ไม่มี interp_status'],
  interp_stale: ['info', 'มี interp_status แต่ไม่มี interp แล้ว'],
  node_no_details: ['info', 'factor/event ไม่มี detail เชื่อมเลย (ช่องว่างที่รู้แล้ว)'],
  event_no_covs: ['info', 'event ไม่ระบุความคุ้มครองที่เกี่ยวข้อง'],
  event_all_n: ['warn', 'event ชี้ไปที่ความคุ้มครองที่เป็น N ในทุกแผน'],
  syn_dup: ['warn', 'คำพ้องเดียวกันชี้ไปหลาย node ชนิดเดียวกัน (router เลือกได้ตัวเดียว)'],
  syn_sub: ['info', 'คำพ้องเป็นส่วนหนึ่งของคำพ้องของ node อื่น (router อาจจับเกิน)'],
  def_term_absent: ['warn', 'คำนิยามที่ไม่ปรากฏในข้อความของเล่มเลย'],
  def_term_not_cited: ['warn', 'คำนิยามไม่ปรากฏในข้อที่ตัวเองอ้าง'],
  def_unroutable: ['warn', 'คำนิยามที่ router หาไม่เจอ (term มีวงเล็บหรือ / และไม่มี syn)'],
  num_uncited: ['info', 'ตัวเลขในคำอธิบายไม่อยู่ในข้อที่อ้าง'],
  detail_unused: ['info', 'detail ที่ไม่มีช่อง node หรือคำถามไหนใช้'],
  rule_unknown_fact: ['error', 'rule อ้าง fact ที่ไม่มีใน facts'],
  rule_bad_when: ['error', 'rule.when มีรูปแบบที่ตัวประเมินอ่านไม่ได้'],
  rule_bad_effect: ['error', 'rule.effect.type ไม่รู้จัก'],
  rule_restore_no_exc: ['warn', 'rule restore บน detail ที่ไม่มี exceptionOf'],
  rule_restore_target: ['warn', 'rule restore ยกเลิกข้อยกเว้นที่ไม่มี rule exclude'],
  rule_ded_kind: ['warn', 'effect deductible บน detail ที่ไม่ใช่ชนิด ded'],
  rule_exclude_kind: ['warn', 'effect exclude บน detail ที่เป็นสิทธิประโยชน์หรือส่วนแรก'],
  rule_amount: ['warn', 'จำนวนเงินใน effect ไม่อยู่ในข้อที่ detail อ้าง'],
  rule_tpl_partial: ['info', 'template เดียวกันมี rule ในบางแผนเท่านั้น'],
  text_internal: ['error', 'ข้อความที่ผู้ใช้และ Claude เห็นมีรหัสภายในหรือโน้ตของคนทำข้อมูล'],
  fact_unused: ['info', 'fact ที่ไม่มี rule ไหนใช้'],
  fact_no_factor: ['info', 'factor ที่ไม่มีใน facts (ถามกลับไม่ได้)']
};
const findings = [];
const add = (check, msg, ids = [], extra = {}) => {
  if (!CHECKS[check]) throw new Error('unknown check ' + check);
  findings.push({ check, sev: extra.sev || CHECKS[check][0], msg, ids, ...(extra.evidence ? { evidence: extra.evidence } : {}) });
};

// ---------- shared lookups ----------
const SUF_RE = /_(t1|t2|t3|t4|t5|ev1|ev2|ev3|cmi)$/;
const sufOf = id => (id.match(SUF_RE) || [])[1] || null;
const tplOf = id => id.replace(SUF_RE, '');
// clause-id prefix -> document (t1_s4_1 -> T1), read from the data rather than hard-coded
const PREFIX_DOC = {};
for (const [k, c] of Object.entries(D.clauses)) PREFIX_DOC[k.split('_')[0]] = c.doc;
const docOfSuffix = s => PREFIX_DOC[s] || null;
const PLAN = Object.fromEntries(D.plans.map(p => [p.id, p]));
const COVS = D.coverages.map(c => c.id);
const DET = D.details;
const kindOf = id => DET[id]?.kind;
const cells = [];
for (const p of D.plans) for (const c of COVS) { const g = D.grants[p.id]?.[c]; if (g) cells.push({ plan: p.id, cov: c, g, at: `${p.id}/${c}` }); }
const cellsOf = id => cells.filter(x => (x.g.details || []).includes(id));
const squash = s => String(s || '').toLowerCase().replace(/\s+/g, '');
const clauseText = k => D.clauses[k]?.text || '';
const body = k => squash(clauseText(k)).replace(/^(ข้อ)?\d+(\.\d+)*\.?/, '');   // drop the clause's own number
const snip = (s, n = 140) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
const list = (xs, n = 6) => xs.length > n ? xs.slice(0, n).join(', ') + ` และอีก ${xs.length - n}` : xs.join(', ');
const baseK = k => k.replace(/_p\d+$/, '');
// parent clause group: t1_s2_8_6 -> t1_s2_8, t1_s4_10_3 -> t1_s4_10; a top-level clause (t1_s4_5) is its own group
const groupOf = k => { const b = baseK(k).split('_'); return b.length > 3 ? b.slice(0, -1).join('_') : b.join('_'); };
const PLAN_NAMES = D.plans.map(p => p.name).sort((a, b) => b.length - a.length);
const INTERP_SUFFIX = ' (ตีความ ต้องยืนยันกับฝ่ายสินไหม)';   // build_data.py appends this to "keep" details
// a description with plan names, the ร.ย.ภ.10 prefix and template suffixes removed, so plan-specific labels are not drift
const normDesc = s => {
  let t = String(s || '').split(INTERP_SUFFIX).join('');
  PLAN_NAMES.forEach(n => { t = t.split(n).join(''); });
  return t.replace(/ร\.ย\.ภ\.\s*10/g, '').replace(/([a-z0-9])_(t1|t2|t3|t4|t5|ev1|ev2|ev3|cmi)(?![a-z0-9])/g, '$1_')
    .replace(/[\s:：,.;()]+/g, '');
};

// ================= 1. coverage cells =================
const PAYLOAD = new Set(['ded', 'ben']);
const NOOP_IN_N = new Set(['excl', 'exc', 'cond']);
const ruleType = id => DET[id]?.rule?.effect?.type;
for (const { at, g } of cells) {
  const ds = g.details || [];
  const ownClauses = g.clauses || [];
  if (g.s === 'N') {
    const pay = ds.filter(id => PAYLOAD.has(kindOf(id)) || ['deductible', 'limit'].includes(ruleType(id)));
    if (pay.length) add('grant_n_payload', `${at} สถานะ N แต่มี ${pay.map(id => `${id} (${kindOf(id)})`).join(', ')}`, [at, ...pay]);
    const noop = ds.filter(id => NOOP_IN_N.has(kindOf(id)) && ruleType(id) !== 'extend');   // an endorsement does change an N cell
    if (noop.length) add('grant_n_rules', `${at} สถานะ N แต่มี ${noop.map(id => `${id} (${kindOf(id)})`).join(', ')}`, [at, ...noop]);
    if (!ds.some(id => kindOf(id) === 'why')) add('grant_n_no_why', `${at} สถานะ N ไม่มี detail ชนิด why`, [at]);
    if (/^\s*คุ้มครอง/.test(g.sum || '')) add('grant_status_sum', `${at} สถานะ N แต่สรุปขึ้นต้นว่า "${snip(g.sum, 50)}"`, [at]);
    continue;
  }
  const viaDetails = ds.flatMap(id => DET[id]?.clauses || []);
  if (!ownClauses.length && !viaDetails.length) add('grant_no_clause', `${at} สถานะ ${g.s} ไม่มีข้อในกรมธรรม์รองรับเลย ทั้งในช่องและใน detail`, [at]);
  else if (!ownClauses.length) {
    add('grant_no_clause', `${at} สถานะ ${g.s} ไม่มีข้อตกลงคุ้มครองของตัวเอง หลักฐานมาจาก detail เท่านั้น (${list([...new Set(viaDetails)], 3)})`, [at],
      { sev: 'warn' });
  }
  const why = ds.filter(id => kindOf(id) === 'why');
  if (why.length) add('grant_why_in_cover', `${at} สถานะ ${g.s} แต่มี detail ชนิด why: ${why.join(', ')}`, [at, ...why], { sev: g.s === 'C' ? 'warn' : 'info' });
  if (g.s === 'K' && !ds.some(id => ['cond', 'ded', 'excl', 'why'].includes(kindOf(id)))) {
    add('grant_k_no_condition', `${at} สถานะ K แต่ไม่มี detail ชนิด cond/ded/excl/why`, [at]);
  }
  if (/^\s*ไม่คุ้มครอง/.test(g.sum || '')) add('grant_status_sum', `${at} สถานะ ${g.s} แต่สรุปขึ้นต้นว่า "${snip(g.sum, 50)}"`, [at]);
}
// example questions: the verdict must agree with the first cell the question cites (the one it is about)
for (const q of D.questions || []) {
  const [p, c] = (q.grants || [])[0] || [];
  const g = D.grants[p]?.[c];
  if (!g || !q.verdict) continue;
  if ((q.verdict === 'N') !== (g.s === 'N')) add('question_verdict', `คำถาม ${q.id} ตอบ ${q.verdict} แต่ช่อง ${p}/${c} เป็น ${g.s}`, [q.id, `${p}/${c}`]);
  else if (q.verdict !== g.s) {
    add('question_verdict', `คำถาม ${q.id} ตอบ ${q.verdict} แต่ช่อง ${p}/${c} เป็น ${g.s} (คำตอบเฉพาะกรณีที่ถาม ต่างจากสถานะรวมของช่องได้)`,
      [q.id, `${p}/${c}`], { sev: 'info' });
  }
}

// ================= 2. exceptions of exclusions =================
for (const [id, d] of Object.entries(DET)) {
  if (d.kind === 'exc' && !d.exceptionOf) add('exc_self_kind', `${id} เป็นชนิด exc แต่ไม่มี exceptionOf`, [id]);
  if (!d.exceptionOf) continue;
  const t = d.exceptionOf, td = DET[t];
  if (d.kind !== 'exc') add('exc_self_kind', `${id} มี exceptionOf แต่เป็นชนิด ${d.kind} ไม่ใช่ exc`, [id]);
  if (!td) continue;   // existence is build_data.py's job
  if (td.kind === 'ded') {
    // the wording does waive a deductible this way (หมวด 4 ข้อ 4 วรรคท้าย), so it is valid, but a C1 "restore" must then cancel a deductible
    add('exc_target_kind', `${id} ยกเลิก ${t} ซึ่งเป็นส่วนแรก (ded) ไม่ใช่ข้อยกเว้น: rule ของ ${id} ต้องยกเลิกส่วนแรก ไม่ใช่ restore ข้อยกเว้น`, [id, t], { sev: 'info' });
  } else if (td.kind !== 'excl') add('exc_target_kind', `${id} ชี้ exceptionOf ไปที่ ${t} ซึ่งเป็นชนิด ${td.kind}`, [id, t]);
  if (sufOf(id) !== sufOf(t)) add('exc_cross_doc', `${id} (${sufOf(id) || 'ไม่มี suffix'}) ยกเลิก ${t} (${sufOf(t) || 'ไม่มี suffix'}) ซึ่งเป็นของเอกสารอื่น`, [id, t]);
  const here = cellsOf(id), there = cellsOf(t);
  const together = here.filter(x => x.g.details.includes(t));
  if (here.length && there.length && !together.length) {
    add('exc_not_together', `${id} อยู่ใน ${list(here.map(x => x.at))} แต่ ${t} อยู่ใน ${list(there.map(x => x.at))} ไม่เคยอยู่ช่องเดียวกัน`, [id, t]);
  }
  here.filter(x => !x.g.details.includes(t)).forEach(x => add('exc_orphan_cell', `${x.at} มี ${id} แต่ไม่มี ${t} ที่มันยกเลิก`, [x.at, id, t]));
  // same plan, the exclusion is in a cell where its exception is not (sometimes intended: ข้อ 9 วรรคหนึ่ง ใช้กับ 1.1 เท่านั้น)
  const plans = new Set(here.map(x => x.plan));
  there.filter(x => plans.has(x.plan) && !x.g.details.includes(id))
    .forEach(x => add('exc_missing_in_cell', `${x.at} มี ${t} แต่ไม่มี ${id} (แผนนี้ใช้ ${id} ใน ${here.filter(h => h.plan === x.plan).map(h => h.cov).join(', ')})`, [x.at, t, id]));
}

// The exception's own description names the sub-clauses it lifts ("ข้อ 8.1–8.5", "(8.6) และ (8.7)", "10.1–10.5") or,
// after "เว้นแต่", the ones it does NOT lift. Only references into an exclusion list count (so "(1.1)" = the coverage
// it applies to is ignored). Every exclusion of that document citing a lifted sub-clause is lifted too, but exceptionOf
// names one detail, so a C1 "restore" would leave the others in force (exc_scope); and when the target bundles
// sub-clauses that are not lifted, restoring the whole target lifts too much (exc_partial, reported under exc_scope).
const firstLine = k => clauseText(k).split('\n')[0].slice(0, 150);
const isExclHeader = k => !!D.clauses[k] && /ยกเว้น|ไม่คุ้มครอง/.test(firstLine(k));
const subRefs = desc => {
  const out = [];
  for (const m of desc.matchAll(/(?<![\d.])(\d+)\.(\d+)(?:\s*[–-]\s*(?:\1\.)?(\d+))?(?![\d.])/g)) {
    const neg = desc.slice(Math.max(0, m.index - 14), m.index).includes('เว้นแต่');
    for (let i = +m[2]; i <= +(m[3] || m[2]); i++) out.push({ ref: `${m[1]}.${i}`, neg });
  }
  return out;
};
const scope = {};   // exception id -> { extra: Set, why: [] }
const scopeOf = id => (scope[id] ||= { extra: new Set(), why: new Set() });
for (const [id, d] of Object.entries(DET)) {
  if (!d.exceptionOf || !d.clauses.length || !DET[d.exceptionOf]) continue;
  // "8.6" in an exception citing t1_s2_9 -> t1_s2_8_6 (same part of the same document); chunked ids (_p1) match their base
  const part = baseK(d.clauses[0]).split('_').slice(0, 2).join('_');
  const refs = subRefs(d.desc).map(r => ({ ...r, key: `${part}_${r.ref.replace('.', '_')}` })).filter(r => isExclHeader(groupOf(r.key)));
  if (!refs.length) continue;
  const pos = new Set(refs.filter(r => !r.neg).map(r => r.key)), neg = new Set(refs.filter(r => r.neg).map(r => r.key));
  const target = DET[d.exceptionOf];
  const targetKeys = [...new Set(target.clauses.map(baseK))].filter(k => isExclHeader(groupOf(k)));
  const lifted = pos.size ? pos : new Set(targetKeys.filter(k => !neg.has(k)));
  const sx = sufOf(id);
  Object.entries(DET).filter(([oid, o]) => oid !== id && oid !== d.exceptionOf && o.kind === 'excl' && sufOf(oid) === sx && o.clauses.some(k => lifted.has(baseK(k))))
    .forEach(([oid]) => { scopeOf(id).extra.add(oid); scopeOf(id).why.add(`ข้อ ${[...pos].map(k => k.split('_').slice(-2).join('.')).join(', ')}`); });
  const kept = targetKeys.filter(k => !lifted.has(k));
  if (kept.length && targetKeys.some(k => lifted.has(k))) {
    add('exc_scope', `${id} ยกเลิกเฉพาะ ${targetKeys.filter(k => lifted.has(k)).join(', ')} แต่ ${d.exceptionOf} รวม ${kept.join(', ')} ที่ไม่ถูกยกเลิกไว้ด้วย: restore ทั้งก้อนจะยกเลิกเกิน ควรแยก ${d.exceptionOf}`,
      [id, d.exceptionOf], { evidence: `${d.clauses[0]}: ${snip(clauseText(d.clauses[0]), 220)}` });
  }
}

// a description that names another template ("ยกเลิกได้ด้วย xod_") promises that detail is next to it in the same
// cell (desc_ref_missing); when that template is an exception, it should also be what the exception lifts (exc_scope)
const TEMPLATES = new Set(Object.keys(DET).filter(sufOf).map(tplOf));
for (const [id, d] of Object.entries(DET)) {
  const named = [...new Set([...(d.desc + ' ' + d.name).matchAll(/(?<![a-z0-9_])([a-z][a-z0-9]*(?:_[a-z0-9]+)*?)_(?:(t1|t2|t3|t4|t5|ev1|ev2|ev3|cmi)(?![a-z0-9])|(?![a-z0-9]))/g)]
    .map(m => m[1]).filter(t => TEMPLATES.has(t) && t !== tplOf(id)))];
  for (const t of named) {
    const want = `${t}_${sufOf(id)}`;
    if (!DET[want]) continue;
    const miss = cellsOf(id).filter(x => !x.g.details.includes(want));
    if (miss.length) add('desc_ref_missing', `${id} บอกว่าเกี่ยวกับ ${t}_ แต่ ${list(miss.map(x => x.at))} ไม่มี ${want}`, [id, want, ...miss.map(x => x.at)]);
    if (DET[want].exceptionOf && DET[want].exceptionOf !== id) { scopeOf(want).extra.add(id); scopeOf(want).why.add(`คำอธิบายของ ${id}`); }
  }
}
for (const [id, s] of Object.entries(scope)) {
  if (!s.extra.size) continue;
  const d = DET[id];
  add('exc_scope', `${id} ยกเลิก ${list([...s.extra])} ด้วย (ตาม${[...s.why].join(' และ')}) แต่ exceptionOf ชี้แค่ ${d.exceptionOf}`,
    [id, d.exceptionOf, ...s.extra], { evidence: `${d.clauses[0]}: ${snip(clauseText(d.clauses[0]), 220)}` });
}

// ================= 3. documents =================
// a corpus-only document that goes with a plan's document (a law or registrar order that amends or governs it, see
// sources.json "with") may be cited next to, or instead of, the plan's own wording
const goesWith = (k, doc) => { const o = D.docs[k]; return (D.meta.corpus_only || []).includes(k) && (!o.with || o.with.includes(doc)); };
const alien = (k, doc) => D.clauses[k] && D.clauses[k].doc !== doc && !goesWith(D.clauses[k].doc, doc);
for (const { plan, at, g } of cells) {
  const doc = PLAN[plan].doc;
  const badOwn = (g.clauses || []).filter(k => D.clauses[k] && D.clauses[k].doc !== doc);
  if (badOwn.length) add('doc_mismatch', `${at} (เอกสาร ${doc}) อ้าง ${list(badOwn)} ของเอกสารอื่น`, [at, ...badOwn]);
  for (const id of g.details || []) {
    const d = DET[id]; if (!d) continue;
    const s = sufOf(id);
    if (s && docOfSuffix(s) && docOfSuffix(s) !== doc) { add('doc_mismatch', `${at} (เอกสาร ${doc}) ใช้ ${id} ซึ่งเป็น detail ของ ${docOfSuffix(s)}`, [at, id]); continue; }
    const other = d.clauses.filter(k => alien(k, doc));
    if (!other.length) continue;
    const own = d.clauses.length - other.length;
    const docs = [...new Set(other.map(k => D.clauses[k].doc))];
    if (!own) add('doc_mismatch', `${at} (เอกสาร ${doc}) ใช้ ${id} ซึ่งอ้างเฉพาะข้อของ ${docs.join(', ')}`, [at, id]);
    else if (d.kind === 'note') {
      add('doc_mismatch', `${at} ใช้ ${id} (note) ที่อ้างข้อของ ${docs.join(', ')} ร่วมกับเล่มของตัวเอง เพื่อเปรียบเทียบข้ามเอกสาร`, [at, id], { sev: 'info' });
    } else add('doc_mismatch', `${at} (เอกสาร ${doc}) ใช้ ${id} ที่อ้าง ${list(other, 3)} ของ ${docs.join(', ')} ด้วย`, [at, id], { sev: 'warn' });
  }
}
// a detail's own suffix vs the documents of its clauses, even when no cell uses it
for (const [id, d] of Object.entries(DET)) {
  const s = sufOf(id); if (!s || !docOfSuffix(s)) continue;
  const other = d.clauses.filter(k => alien(k, docOfSuffix(s)));
  if (other.length && !cellsOf(id).length) add('doc_mismatch', `${id} (${docOfSuffix(s)}) อ้าง ${list(other, 3)} ของเอกสารอื่น`, [id], { sev: 'warn' });
}
for (const [plan, byTopic] of Object.entries(D.terms || {})) {
  const doc = PLAN[plan]?.doc;
  for (const [t, x] of Object.entries(byTopic)) {
    // a term may cite a document that goes with the plan's wording (the premium tariff for ncb, malus, pay, rating, discount)
    const bad = (x.clauses || []).filter(k => alien(k, doc));
    if (bad.length) add('doc_mismatch', `terms ${plan}/${t} (เอกสาร ${doc}) อ้าง ${list(bad, 3)} ของเอกสารอื่น`, [`${plan}/${t}`, ...bad]);
  }
}

// ================= 4. templates across plans =================
const byTpl = {};
for (const id of Object.keys(DET)) if (sufOf(id)) (byTpl[tplOf(id)] ||= []).push(id);
for (const [t, ids] of Object.entries(byTpl)) {
  if (ids.length < 2) continue;
  const kinds = {};
  ids.forEach(id => (kinds[DET[id].kind] ||= []).push(id));
  if (Object.keys(kinds).length > 1) add('tpl_kind', `template ${t}: ${Object.entries(kinds).map(([k, xs]) => `${k} (${list(xs, 3)})`).join(' / ')}`, ids);
  const excT = {};
  ids.filter(id => DET[id].exceptionOf).forEach(id => (excT[tplOf(DET[id].exceptionOf)] ||= []).push(id));
  if (Object.keys(excT).length > 1) add('tpl_exc', `template ${t} ยกเลิกคนละอย่าง: ${Object.entries(excT).map(([k, xs]) => `${k}_ (${list(xs, 3)})`).join(' / ')}`, ids);
  if (Object.keys(excT).length && ids.some(id => !DET[id].exceptionOf)) {
    add('tpl_exc', `template ${t}: ${list(ids.filter(id => !DET[id].exceptionOf))} ไม่มี exceptionOf แต่แผนอื่นมี`, ids);
  }
  // wording drift: cited text identical (ignoring the clause's own number), description not
  const byText = {};
  ids.forEach(id => { const key = DET[id].clauses.map(body).join('|'); if (key) (byText[key] ||= []).push(id); });
  for (const same of Object.values(byText)) {
    if (same.length < 2) continue;
    const variants = {};
    same.forEach(id => (variants[normDesc(DET[id].name) + '#' + normDesc(DET[id].desc)] ||= []).push(id));
    if (Object.keys(variants).length < 2) continue;
    const groups = Object.values(variants);
    add('tpl_drift', `template ${t}: ถ้อยคำในเล่มเหมือนกันแต่คำอธิบายมี ${groups.length} แบบ: ${groups.map(g => list(g, 3)).join(' / ')}`, same,
      { evidence: groups.map(g => `${g[0]}: ${snip(DET[g[0]].desc, 160)}`).join(' ⟷ ') });
  }
}
// where a template sits: for each coverage, the plans that have the template and a non-N cell there should agree
const placed = {};   // template -> plan -> Set(cov)
for (const { plan, cov, g } of cells) for (const id of g.details || []) if (sufOf(id)) ((placed[tplOf(id)] ||= {})[plan] ||= new Set()).add(cov);
for (const [t, byPlan] of Object.entries(placed)) {
  const plans = Object.keys(byPlan);
  if (plans.length < 2) continue;
  for (const cov of COVS) {
    const live = plans.filter(p => D.grants[p][cov] && D.grants[p][cov].s !== 'N');
    const has = live.filter(p => byPlan[p].has(cov)), lacks = live.filter(p => !byPlan[p].has(cov));
    if (has.length && lacks.length) {
      add('tpl_cell_asym', `template ${t} อยู่ในช่อง ${cov} ของ ${has.join(', ')} แต่ไม่อยู่ในช่อง ${cov} ของ ${lacks.join(', ')} (แผนหลังใช้ใน ${lacks.map(p => [...byPlan[p]].join('+')).join(' / ')})`,
        [t, cov, ...has, ...lacks]);
    }
  }
}
// within one plan: an exclusion missing from a cell that already carries other exclusions of the same exclusion list
// (e.g. หมวด 4 ข้อ 10 "การยกเว้นการใช้อื่นๆ": 10.2 and 10.4 are in a cell, 10.3 is not). An exclusion about the driver or
// the use of the car (linked from a driver_state / usage factor) applies whatever happened, so its absence is a warn;
// one about the kind of loss (wear and tear, theft by a spouse) may simply not fit that peril, so it is info.
const PERIL_FREE = new Set(['driver_state', 'usage']);
const factorTypesOf = id => new Set((D.factors || []).filter(f => (f.details || []).includes(id)).map(f => f.type));
for (const p of D.plans) {
  const live = cells.filter(x => x.plan === p.id && x.g.s !== 'N');
  const excls = [...new Set(live.flatMap(x => x.g.details.filter(id => kindOf(id) === 'excl')))];
  for (const id of excls) {
    const grp = new Set(DET[id].clauses.map(groupOf).filter(isExclHeader));
    if (!grp.size) continue;
    const holders = live.filter(x => x.g.details.includes(id));
    const perilFree = [...factorTypesOf(id)].some(t => PERIL_FREE.has(t));
    for (const x of live) {
      if (x.g.details.includes(id)) continue;
      const sib = x.g.details.filter(o => o !== id && kindOf(o) === 'excl' && DET[o].clauses.some(k => grp.has(groupOf(k))));
      if (!sib.length) continue;
      add('excl_sibling_gap', `${x.at} มี ${list(sib, 4)} จากข้อ ${[...grp].join(', ')} แต่ไม่มี ${id} (อยู่ใน ${holders.map(h => h.cov).join(', ')})${perilFree ? '' : ' · ข้อยกเว้นนี้ขึ้นกับชนิดความเสียหาย อาจตั้งใจ'}`,
        [x.at, id, ...sib], { sev: perilFree ? 'warn' : 'info', evidence: `${DET[id].clauses[0]}: ${snip(clauseText(DET[id].clauses[0]), 160)}` });
    }
  }
}

// ================= 5. nodes: interpretation, links, events =================
const NODE_GROUPS = ['events', 'factors', 'definitions'];
for (const grp of NODE_GROUPS) for (const n of D[grp] || []) {
  if (n.interp && !n.interp_status) add('interp_no_status', `${grp} ${n.id} มี interp แต่ไม่มี interp_status`, [n.id]);
  if (!n.interp && n.interp_status) add('interp_stale', `${grp} ${n.id} มี interp_status=${n.interp_status} แต่ไม่มี interp`, [n.id]);
}
for (const [id, d] of Object.entries(DET)) {
  if (d.interp && !d.interp_status) add('interp_no_status', `detail ${id} มี interp แต่ไม่มี interp_status`, [id]);
  if (!d.interp && d.interp_status) add('interp_stale', `detail ${id} มี interp_status=${d.interp_status} แต่ไม่มี interp`, [id]);
}
for (const grp of ['events', 'factors']) for (const n of D[grp] || []) {
  if (!(n.details || []).length) add('node_no_details', `${grp} ${n.id} (${n.name}) ไม่มี detail เชื่อม`, [n.id]);
}
for (const e of D.events || []) {
  const covs = e.covs || [];
  if (!covs.length) { add('event_no_covs', `event ${e.id} (${e.name}) ไม่ระบุความคุ้มครอง`, [e.id]); continue; }
  const anyLive = covs.some(c => D.plans.some(p => D.grants[p.id]?.[c] && D.grants[p.id][c].s !== 'N'));
  if (!anyLive) add('event_all_n', `event ${e.id} ชี้ไปที่ ${covs.join(', ')} ซึ่งเป็น N ในทุกแผน`, [e.id]);
}
const usedDetails = new Set(cells.flatMap(x => x.g.details || []));
['events', 'factors', 'recovery'].forEach(grp => (D[grp] || []).forEach(n => (n.details || []).forEach(id => usedDetails.add(id))));
(D.questions || []).forEach(q => (q.paths || []).flat().forEach(id => usedDetails.add(id)));
Object.keys(DET).filter(id => !usedDetails.has(id)).forEach(id => add('detail_unused', `${id} (${DET[id].kind}) ไม่มีช่อง node หรือคำถามไหนใช้`, [id]));

// ================= 6. synonyms (router) =================
// route.js matches events and factors separately, longest synonym first, and a matched span is consumed within that
// group only; topics are matched without consuming. So an exact duplicate inside a group hides one node, and a short
// synonym inside a longer synonym of ANOTHER group always fires along with it.
const SYN_GROUPS = [['events', D.events], ['factors', D.factors], ['definitions', D.definitions], ['topics', D.topics], ['out_of_scope', D.out_of_scope],
  ['deadlines', D.deadlines], ['recovery', D.recovery]];
const synRows = [];
for (const [grp, rows] of SYN_GROUPS) for (const n of rows || []) for (const s of n.syn || []) { const k = squash(s); if (k) synRows.push({ grp, id: n.id, k }); }
const owners = {};
for (const r of synRows) ((owners[r.grp + '|' + r.k] ||= new Set())).add(r.id);
for (const [key, ids] of Object.entries(owners)) {
  if (ids.size < 2) continue;
  const [grp, k] = key.split('|');
  add('syn_dup', `คำพ้อง "${k}" ใช้ซ้ำใน ${grp}: ${[...ids].join(', ')}`, [...ids]);
}
const ROUTED = new Set(['events', 'factors', 'topics']);
const subs = {};
for (const a of synRows) {
  if (!ROUTED.has(a.grp)) continue;
  for (const b of synRows) {
    if (!ROUTED.has(b.grp) || a.id === b.id || a.k === b.k || !b.k.includes(a.k)) continue;
    const key = `${a.grp} ${a.id} "${a.k}"`;
    ((subs[key] ||= { a, hits: [] }).hits).push(b);
  }
}
// Thai word boundaries (ICU via Intl.Segmenter): "ระเบิด" in "ยาง|ระเบิด" is a whole word (the longer synonym is a more
// specific case of the same thing), "ลักรถ" in "ผลัก|รถ" or "ลูก" in "ลูกเห็บ" is a piece of another word (a false hit)
const SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
const aligned = (short, long) => {
  if (!SEG) return true;
  const cuts = new Set([0]);
  for (const s of SEG.segment(long)) cuts.add(s.index + s.segment.length);
  for (let i = long.indexOf(short); i >= 0; i = long.indexOf(short, i + 1)) if (cuts.has(i) && cuts.has(i + short.length)) return true;
  return false;
};
for (const { a, hits } of Object.values(subs)) {
  const crossOf = b => b.grp !== a.grp || a.grp === 'topics';   // no consuming across groups (or among topics): both fire
  const broken = hits.filter(b => !aligned(a.k, b.k));
  const shown = hits.map(b => `"${b.k}" (${b.grp === a.grp ? '' : b.grp + ' '}${b.id}${aligned(a.k, b.k) ? '' : ', คนละคำ'})`);
  const cross = hits.filter(crossOf);
  const bad = broken.filter(crossOf);
  add('syn_sub', `"${a.k}" ของ ${a.grp} ${a.id} อยู่ใน ${list(shown, 4)}${cross.length ? ` · ${cross.length} คำอยู่ต่างกลุ่ม จึงจับทั้งคู่เสมอ` : ''}` +
    (bad.length ? ` · "${a.k}" เป็นแค่ส่วนหนึ่งของคำใน ${bad.map(b => `"${b.k}"`).join(', ')}: router จับ ${a.id} ผิด` : ''),
  [a.id, ...new Set(hits.map(b => b.id))], { sev: bad.length ? 'warn' : 'info' });
}

// ================= 7. definitions =================
const ALL_TEXT = Object.entries(D.clauses).map(([k, c]) => [k, squash(c.text)]);
const termForms = term => {
  const t = String(term || '').replace(/[“”"]/g, '').replace(/\([^)]*\)/g, ' ');
  return [...new Set(t.split('/').map(squash).filter(x => x.length > 1).flatMap(x => [x, x.replace(/^(ความ|การ)/, '')]).filter(x => x.length > 1))];
};
for (const d of D.definitions || []) {
  const forms = termForms(d.term);
  const own = (d.clauses || []).filter(k => forms.some(f => squash(clauseText(k)).includes(f)));
  const anywhere = ALL_TEXT.filter(([, t]) => forms.some(f => t.includes(f))).map(([k]) => k);
  if (!anywhere.length) {
    // a descriptive label ("การนับอายุแบตเตอรี่" for "การนับอายุการใช้งานของแบตเตอรี่…") rather than a quoted term:
    // every word of it is in the cited text, just not side by side
    const own = squash((d.clauses || []).map(clauseText).join(' '));
    const words = SEG ? forms.slice(0, 1).flatMap(f => [...SEG.segment(f)].map(s => s.segment)).filter(w => w.length > 1) : [];
    if (words.length > 1 && words.every(w => own.includes(w))) {
      add('def_term_absent', `${d.id} คำว่า "${d.term}" ไม่มีในเล่มตรงตัว แต่ทุกคำ (${words.join(' ')}) อยู่ในข้อที่อ้าง: เป็นป้ายอธิบาย`, [d.id], { sev: 'info' });
    } else add('def_term_absent', `${d.id} คำว่า "${d.term}" ไม่ปรากฏในข้อใดของเล่มเลย`, [d.id]);
  }
  else if (!own.length) add('def_term_not_cited', `${d.id} คำว่า "${d.term}" ไม่อยู่ในข้อที่อ้าง (${list(d.clauses, 3)}) แต่อยู่ใน ${list(anywhere, 3)}`, [d.id]);
  // route.js definitionsIn() looks for the squashed term itself in the question, and ignores syn
  const routed = squash(d.term).replace(/[“”"]/g, '');
  if (/[()/]/.test(routed) && !(d.syn || []).length) {
    add('def_unroutable', `${d.id} "${d.term}" จะไม่มีวันตรงกับคำถาม (router ใช้ term ทั้งก้อนรวมวงเล็บ) และไม่มี syn`, [d.id]);
  }
}

// ================= 8. numbers a summary states but its cited clauses do not =================
// only amounts with a unit written in digits (บาท, วัน): percentages are often spelled out in Thai ("ร้อยละยี่สิบ")
const numsIn = s => (String(s).match(/\d[\d,]*/g) || []).map(x => x.replace(/,/g, ''));
const amounts = s => [...new Set([...String(s).matchAll(/(\d[\d,]*)\s*(บาท|วัน)/g)].map(m => m[1].replace(/,/g, '')).filter(x => +x >= 2))];
const checkNums = (label, text, clauses, ids) => {
  const want = amounts(text);
  if (!want.length || !clauses.length) return;
  const have = new Set(clauses.flatMap(k => numsIn(clauseText(k))));
  const miss = want.filter(x => !have.has(x));
  if (!miss.length) return;
  const doc = D.clauses[clauses[0]]?.doc;
  const groups = new Set(clauses.map(groupOf));
  const located = miss.map(x => {
    const inDoc = Object.keys(D.clauses).filter(k => D.clauses[k].doc === doc && numsIn(clauseText(k)).includes(x));
    const near = inDoc.find(k => groups.has(groupOf(k)) || clauses.some(c => k === groupOf(c)));
    return { x, near, inDoc };
  });
  // in another chunk or the heading of the same clause: the citation is short by one chunk (warn, the fix is to add it);
  // somewhere else in the document: may be a coincidence (info); nowhere in the document: unsupported figure (warn)
  const sure = located.filter(l => l.near || !l.inDoc.length);
  const msg = located.map(l => `${Number(l.x).toLocaleString('en-US')} (${l.near ? 'อยู่ที่ ' + l.near + ' ซึ่งไม่ได้อ้าง' : l.inDoc.length ? 'มีใน ' + list(l.inDoc, 2) : 'ไม่อยู่ในเล่มเลย'})`).join(', ');
  add('num_uncited', `${label}: ${msg}`, ids, { sev: sure.length ? 'warn' : 'info' });
};
for (const [id, d] of Object.entries(DET)) checkNums(`detail ${id}`, d.name + ' ' + d.desc, d.clauses, [id]);
for (const { at, g } of cells) checkNums(`ช่อง ${at}`, g.sum || '', [...(g.clauses || []), ...(g.details || []).flatMap(id => DET[id]?.clauses || [])], [at]);
for (const [plan, byTopic] of Object.entries(D.terms || {})) for (const [t, x] of Object.entries(byTopic)) checkNums(`terms ${plan}/${t}`, x.sum || '', x.clauses || [], [`${plan}/${t}`]);
for (const n of D.deadlines || []) checkNums(`deadline ${n.id}`, [n.when, n.what, n.note].filter(Boolean).join(' '), n.clauses || [], [n.id]);

// ================= 9. rules (C1), only when ingest/knowledge/rules.py has filled them =================
const FACTS = Array.isArray(D.facts) ? D.facts : D.facts && typeof D.facts === 'object' ? Object.entries(D.facts).map(([id, f]) => ({ id, ...f })) : null;
const ruled = Object.entries(DET).filter(([, d]) => d.rule);
const EFFECTS = new Set(['exclude', 'restore', 'deductible', 'recourse', 'limit', 'extend']);
if (FACTS && (FACTS.length || ruled.length)) {
  const factIds = new Set(FACTS.map(f => f.id));
  const usedFacts = new Set();
  const walk = (w, out, bad) => {
    if (typeof w === 'string') { out.push(w); return; }
    if (!w || typeof w !== 'object' || Array.isArray(w)) { bad.push(JSON.stringify(w)); return; }
    const keys = Object.keys(w);
    if (keys.length !== 1 || !['all', 'any', 'not'].includes(keys[0])) { bad.push(JSON.stringify(w)); return; }
    if (keys[0] === 'not') walk(w.not, out, bad);
    // {all: []} is "always" (an unconditional rule); an empty {any: []} can never be true, so it is a mistake
    else if (!Array.isArray(w[keys[0]]) || (keys[0] === 'any' && !w.any.length)) bad.push(JSON.stringify(w));
    else w[keys[0]].forEach(x => walk(x, out, bad));
  };
  for (const [id, d] of ruled) {
    const { when, effect } = d.rule;
    const refs = [], bad = [];
    if (when !== undefined && when !== null) walk(when, refs, bad);
    refs.forEach(f => usedFacts.add(f));
    const unknown = [...new Set(refs.filter(f => !factIds.has(f)))];
    if (unknown.length) add('rule_unknown_fact', `${id} rule.when อ้าง fact ที่ไม่มี: ${unknown.join(', ')}`, [id, ...unknown]);
    if (bad.length) add('rule_bad_when', `${id} rule.when อ่านไม่ได้: ${snip(bad[0], 80)}`, [id]);
    const type = effect?.type;
    if (!EFFECTS.has(type)) { add('rule_bad_effect', `${id} effect.type = ${JSON.stringify(type)} (ใช้ได้: ${[...EFFECTS].join(', ')})`, [id]); continue; }
    if (type === 'restore') {
      if (!d.exceptionOf) add('rule_restore_no_exc', `${id} มี rule restore แต่ไม่มี exceptionOf จึงไม่รู้ว่ายกเลิกอะไร`, [id]);
      else if (DET[d.exceptionOf] && DET[d.exceptionOf].rule?.effect?.type !== 'exclude' && DET[d.exceptionOf].kind === 'excl') {
        add('rule_restore_target', `${id} restore ${d.exceptionOf} แต่ ${d.exceptionOf} ไม่มี rule exclude ให้ยกเลิก`, [id, d.exceptionOf]);
      }
    }
    if (type === 'deductible' && d.kind !== 'ded') add('rule_ded_kind', `${id} effect deductible แต่เป็นชนิด ${d.kind}`, [id]);
    if (type === 'exclude' && ['ben', 'ded'].includes(d.kind)) add('rule_exclude_kind', `${id} effect exclude แต่เป็นชนิด ${d.kind}`, [id]);
    if (type === 'exclude' && ['cond', 'note', 'exc'].includes(d.kind)) add('rule_exclude_kind', `${id} effect exclude บน detail ชนิด ${d.kind}`, [id], { sev: 'info' });
    const amount = effect.amount ?? effect.max ?? effect.limit;
    if (typeof amount === 'number' && amount >= 100 && !d.clauses.some(k => numsIn(clauseText(k)).includes(String(amount)))) {
      add('rule_amount', `${id} effect ${type} ${amount.toLocaleString('en-US')} บาท แต่ข้อที่อ้าง (${list(d.clauses, 2)}) ไม่มีตัวเลขนี้`, [id]);
    }
    if (!cellsOf(id).length) add('detail_unused', `${id} มี rule แต่ไม่อยู่ในช่องไหน ตัวประเมินจะไม่เห็น`, [id]);
  }
  for (const [t, ids] of Object.entries(byTpl)) {
    const withRule = ids.filter(id => DET[id].rule);
    if (withRule.length && withRule.length < ids.length) {
      add('rule_tpl_partial', `template ${t}: มี rule ที่ ${list(withRule, 3)} แต่ไม่มีที่ ${list(ids.filter(id => !DET[id].rule), 3)}`, ids);
    }
  }
  FACTS.filter(f => !usedFacts.has(f.id)).forEach(f => add('fact_unused', `fact ${f.id} ไม่มี rule ไหนใช้`, [f.id]));
  (D.factors || []).filter(f => !factIds.has(f.id)).forEach(f => add('fact_no_factor', `factor ${f.id} ไม่อยู่ใน facts`, [f.id]));
}

// ---------- 10. notes of whoever wrote the data, left in a text the page shows and Claude reads ----------
(function walk(v, path) {
  if (typeof v === 'string') {
    if (/[ก-๙]/.test(v) && /\b[a-z][a-z0-9]*_[a-z0-9_]*|\bgraph\b|\{p\}/i.test(v)) add('text_internal', `${path}: ${v.slice(0, 120)}`, [path.split('.')[1] || path]);
  } else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, path ? path + '.' + k : k));
})({ ...D, clauses: undefined }, '');

// ---------- output ----------
const SEVS = ['error', 'warn', 'info'];
const count = sev => findings.filter(f => f.sev === sev).length;
const byCheck = {};
findings.forEach(f => (byCheck[f.check] ||= []).push(f));
const order = Object.keys(CHECKS);
const sevRank = f => SEVS.indexOf(f.sev);
const checksSorted = order.filter(c => byCheck[c]).sort((a, b) => Math.min(...byCheck[a].map(sevRank)) - Math.min(...byCheck[b].map(sevRank)) || order.indexOf(a) - order.indexOf(b));
const rulesState = FACTS && (FACTS.length || ruled.length) ? `${FACTS.length} facts, ${ruled.length} rules` : 'ยังไม่มี facts/rule (ข้ามหมวด 9)';
const summary = { error: count('error'), warn: count('warn'), info: count('info'), checks: Object.keys(CHECKS).length, rules: rulesState, built: D.meta?.built };

const md = [`# Semantic lint ของกราฟ (${D.meta?.built || ''})`, '',
  'สร้างโดย `node eval/lint_graph.mjs` · build_data.py ตรวจว่า reference มีอยู่จริง ส่วนนี้ตรวจความหมาย',
  'error = กราฟขัดกับถ้อยคำในเล่ม (หรือ C1 จะคำนวณผิด) · warn = น่าจะผิดหรือไม่สอดคล้อง ควรมีคนดู · info = ช่องว่างที่รู้แล้วหรือการออกแบบ', '',
  `รวม error ${summary.error} · warn ${summary.warn} · info ${summary.info} · ตรวจ ${summary.checks} แบบ · rules: ${rulesState}`, '',
  '| ตรวจ | ความหมาย | error | warn | info |', '|---|---|---|---|---|',
  ...order.map(c => { const fs = byCheck[c] || []; const n = s => fs.filter(f => f.sev === s).length || ''; return `| \`${c}\` | ${CHECKS[c][1]} | ${n('error')} | ${n('warn')} | ${n('info')} |`; })];
for (const c of checksSorted) {
  md.push('', `## \`${c}\` · ${CHECKS[c][1]}`, '');
  byCheck[c].slice().sort((a, b) => sevRank(a) - sevRank(b)).forEach(f => {
    md.push(`- **${f.sev}** ${f.msg.replace(/\|/g, '/')}`);
    if (f.evidence) md.push(`  - หลักฐาน: ${f.evidence.replace(/\|/g, '/')}`);
  });
}
if (!DATA_ARG) {
  mkdirSync(new URL('../out/reports/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../out/reports/lint.md', import.meta.url), md.join('\n') + '\n');
}

if (JSON_OUT) {
  console.log(JSON.stringify({ summary, findings }, null, 2));
} else {
  const SHOW = 4;
  for (const c of checksSorted) {
    const fs = byCheck[c].slice().sort((a, b) => sevRank(a) - sevRank(b));
    const tally = SEVS.map(s => [s, fs.filter(f => f.sev === s).length]).filter(([, n]) => n).map(([s, n]) => `${s} ${n}`).join(' · ');
    console.log(`\n${c}  (${tally})  ${CHECKS[c][1]}`);
    fs.slice(0, SHOW).forEach(f => console.log(`  ${f.sev.padEnd(5)} ${f.msg}`));
    if (fs.length > SHOW) console.log(`  … และอีก ${fs.length - SHOW} รายการ`);
  }
  console.log(`\nรวม error ${summary.error} · warn ${summary.warn} · info ${summary.info} · rules: ${rulesState}` + (DATA_ARG ? '' : ' · รายงาน out/reports/lint.md'));
}
if (STRICT && summary.error) process.exit(1);
