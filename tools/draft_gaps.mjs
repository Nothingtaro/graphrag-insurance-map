// E2: ask Claude to DRAFT graph nodes for the policy chunks that no node cites yet
// (the "real gaps" of gap_report.mjs), check every draft mechanically, and write a review sheet for a human.
// Drafts are never merged into the graph: a reviewer copies the accepted ones into graph.py / graph_ext.py by hand.
//   node --env-file=.env tools/draft_gaps.mjs             every document, one API call per document (about 10)
//   node --env-file=.env tools/draft_gaps.mjs --doc CMI   one document; merged into the existing output
//   node tools/draft_gaps.mjs --dry [--doc T1]            build the prompts, print size and cost estimate, no API call
//                                                          (with --doc it also prints that document's prompt)
//   --effort low|medium|high                               thinking effort (default medium)
//   --model claude-opus-5-5                                another model (default claude-haiku-5-5, the cheapest; must be in PRICES)
//   node tools/draft_gaps.mjs --selftest                  run the checks on made-up good and bad drafts, no API call
//   node tools/draft_gaps.mjs --recheck [--doc T1]        re-run the checks and rewrite both files from the saved drafts
//                                                          (e.g. after data.js changed), no API call
// Output: out/reports/gap_drafts.json (every draft, verified or not, with the reasons) and out/reports/gap_drafts.md.
// Checks (deterministic): every quote is a substring of the gap chunk (whitespace removed, as build_data.squash does),
// the node cites the gap chunk and otherwise only its neighbours, and kind / plan / coverage / topic ids exist in DATA.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import { md } from './md.mjs';

const D = new Function(readFileSync(new URL('../public/js/data.js', import.meta.url), 'utf8') + ';return DATA')();
const args = process.argv.slice(2);
const opt = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const DRY = args.includes('--dry');
const RECHECK = args.includes('--recheck');
const DOC = opt('--doc');
const EFFORT = opt('--effort') || 'medium';
const MODEL = opt('--model') || 'claude-haiku-5-5';
const MAX_TOKENS = 16000;            // per call; also the worst case the budget guard assumes
const BUDGET = 3.0;                  // US$ for the whole run
// US$ per 1M tokens. Claude Haiku 5.5 has two rate cards: a prompt over 100K tokens (input + cache) is billed at `long`.
const PRICES = {
  'claude-haiku-5-5': { in: 0.10, out: 0.50, cacheWrite: 0.125, cacheRead: 0.01,
    long: { above: 100000, in: 0.50, out: 2.50, cacheWrite: 0.625, cacheRead: 0.05 } },
  'claude-opus-5-5': { in: 4, out: 20, cacheWrite: 5, cacheRead: 0.2 },
};
if (!PRICES[MODEL]) { console.error(`ไม่มีราคาของ ${MODEL} (มี ${Object.keys(PRICES).join(', ')}) จึงคุมงบไม่ได้`); process.exit(2); }
const PRICE = PRICES[MODEL];
const priceFor = promptTokens => PRICE.long && promptTokens > PRICE.long.above ? PRICE.long : PRICE;
// Claude Haiku 5.5 has no server-side fallback (a declined request stays declined); the refusal is recorded per document
const FALLBACK = !/haiku/i.test(MODEL);
const OUT_JSON = new URL('../out/reports/gap_drafts.json', import.meta.url);
const OUT_MD = new URL('../out/reports/gap_drafts.md', import.meta.url);

// ---------------------------------------------------------------- gaps (same classification as gap_report.mjs)
const citedBy = new Map();   // chunk id -> labels of the nodes that cite it
const cite = (ids, label) => (ids || []).forEach(k => { if (!citedBy.has(k)) citedBy.set(k, []); citedBy.get(k).push(label); });
Object.entries(D.grants).forEach(([p, byCov]) => Object.entries(byCov).forEach(([c, g]) => cite(g.clauses, `grant ${p}/${c}`)));
Object.entries(D.details).forEach(([id, d]) => cite(d.clauses, `detail ${id} "${d.name}"`));
Object.entries(D.terms || {}).forEach(([p, byTopic]) => Object.entries(byTopic).forEach(([t, x]) => cite(x.clauses, `term ${p}/${t}`)));
['events', 'factors', 'definitions', 'deadlines', 'recovery'].forEach(g => (D[g] || []).forEach(n => cite(n.clauses, `${g} ${n.id}`)));
(D.questions || []).forEach(q => { cite(q.cite, `question ${q.id}`); (q.paths || []).forEach(p => cite(p.filter(k => D.clauses[k]), `question ${q.id}`)); });
if (D.vehicles && D.vehicles.definition) cite(Object.values(D.vehicles.definition).filter(Boolean), 'vehicle');

const base = k => k.replace(/_p\d+$/, '');
const citedBase = new Set([...citedBy.keys()].map(base));
const HEADING = 60;
const flat = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const sq = s => String(s ?? '').replace(/\s+/g, '');   // build_data.squash: Thai text here has stray spaces
const DOCS = Object.keys(D.docs);
const keysOf = {};
Object.keys(D.clauses).forEach(k => (keysOf[D.clauses[k].doc] ||= []).push(k));
const gapsOf = Object.fromEntries(DOCS.map(doc => [doc, (keysOf[doc] || [])
  .filter(k => !citedBy.has(k) && !citedBase.has(base(k)) && flat(D.clauses[k].text).length >= HEADING)]));

// assert: same counts as gap_report.mjs --summary
const summary = execFileSync(process.execPath, [fileURLToPath(new URL('gap_report.mjs', import.meta.url)), '--summary'], { encoding: 'utf8' }).trim();
const theirs = Object.fromEntries([...summary.matchAll(/(?:: | · )([A-Z][A-Z0-9]*) (\d+)/g)].map(m => [m[1], +m[2]]));
const theirTotal = +(summary.match(/รวม (\d+)/) || [])[1];
const ourTotal = DOCS.reduce((a, d) => a + gapsOf[d].length, 0);
const mismatch = DOCS.filter(d => theirs[d] !== gapsOf[d].length);
if (mismatch.length || theirTotal !== ourTotal) {
  console.error(`จำนวนช่องว่างไม่ตรงกับ gap_report.mjs: ${mismatch.map(d => `${d} ${gapsOf[d].length}≠${theirs[d]}`).join(', ')} รวม ${ourTotal}≠${theirTotal}`);
  process.exit(1);
}
if (DOC && !D.docs[DOC]) { console.error(`ไม่มีเอกสาร ${DOC} ใช้ได้: ${DOCS.join(', ')}`); process.exit(2); }
const RUN_DOCS = (DOC ? [DOC] : DOCS).filter(d => gapsOf[d].length);

// ---------------------------------------------------------------- context per document
const NB_KIDS = 6, NB_CHARS = 350;
const cut = (s, n) => { s = flat(s); return s.length > n ? s.slice(0, n) + '…' : s; };
const plansOf = doc => D.plans.filter(p => p.doc === doc);
const prefixOf = doc => (keysOf[doc][0] || '').split('_')[0];
const inDoc = (ids, doc) => (ids || []).some(k => D.clauses[k] && D.clauses[k].doc === doc);

// neighbours: previous and next chunk, other parts of the same clause, and its sub-clauses (same section only)
function neighbours(k) {
  const c = D.clauses[k], ks = keysOf[c.doc], i = ks.indexOf(k), b = base(k), out = [];
  const add = x => { if (x && x !== k && !out.includes(x) && D.clauses[x].sec === c.sec) out.push(x); };
  add(ks[i - 1]);
  ks.filter(x => base(x) === b).forEach(add);
  ks.filter(x => x.startsWith(b + '_') && base(x) !== b).slice(0, NB_KIDS).forEach(add);
  add(ks[i + 1]);
  return out;
}

const DETAIL_KINDS = ['cond', 'ded', 'excl', 'exc', 'why', 'note', 'ben'];
const KIND_TH = { cond: 'เงื่อนไข', ded: 'ค่าเสียหายส่วนแรก/เงินที่ผู้เอาประกันจ่ายเอง', excl: 'ข้อยกเว้น', exc: 'ข้อยกเว้นของข้อยกเว้น',
  why: 'เหตุที่ไม่คุ้มครอง', note: 'หมายเหตุ/การตีความ', ben: 'สิทธิประโยชน์/วงเงิน' };
const TECH = { cond: 'Condition', ded: 'Deductible', excl: 'Exclusion', exc: 'ExclusionException', why: 'NotCoveredReason', note: 'Note', ben: 'Benefit' };
const ownFirst = (rows, doc) => [...rows.filter(r => r.own), ...rows.filter(r => !r.own)];

function examples(doc) {
  const out = [];
  for (const kind of DETAIL_KINDS) {
    const rows = ownFirst(Object.entries(D.details).filter(([, d]) => d.kind === kind && d.clauses.length)
      .map(([id, d]) => ({ id, d, own: inDoc(d.clauses, doc) })), doc).slice(0, 2);
    rows.forEach(({ id, d }) => out.push(`detail ${id}: ${JSON.stringify({ kind, name: d.name, desc: cut(d.desc, 160), clauses: d.clauses.slice(0, 2) })}`));
  }
  const tp = plansOf(doc).find(p => D.terms[p.id]) || D.plans[0];
  Object.entries(D.terms[tp.id] || {}).slice(0, 2).forEach(([t, x]) =>
    out.push(`term terms["${tp.id}"]["${t}"]: ${JSON.stringify({ sum: cut(x.sum, 200), clauses: x.clauses.slice(0, 2) })}`));
  for (const kind of ['Deadline', 'Obligation']) {
    const rows = ownFirst(D.deadlines.filter(n => n.kind === kind).map(n => ({ n, own: inDoc(n.clauses, doc) })), doc);
    rows.slice(0, kind === 'Deadline' ? 2 : 1).forEach(({ n }) => out.push(`deadline ${n.id}: ${JSON.stringify({ kind, who: n.who, when: n.when, what: cut(n.what, 160), clauses: oneClause(n.clauses, doc) })}`));
  }
  ownFirst(D.definitions.map(n => ({ n, own: inDoc(n.clauses, doc) })), doc).slice(0, 2).forEach(({ n }) =>
    out.push(`definition ${n.id}: ${JSON.stringify({ term: n.term, desc: cut(n.desc, 160), clauses: oneClause(n.clauses, doc) })}`));
  return out;
}
const oneClause = (ids, doc) => { const own = ids.filter(k => D.clauses[k].doc === doc); return (own.length ? own : ids).slice(0, 1); };

function existing(doc) {
  const plans = plansOf(doc);
  return [
    'details: ' + Object.entries(D.details).filter(([, d]) => inDoc(d.clauses, doc)).map(([id, d]) => `${id} [${d.kind}] ${d.name}`).join(' · '),
    'terms: ' + plans.map(p => `${p.id}: ${Object.keys(D.terms[p.id] || {}).join(', ') || '(ไม่มี)'}`).join(' · '),
    'deadlines: ' + D.deadlines.filter(n => inDoc(n.clauses, doc)).map(n => `${n.id} [${n.kind}] ${cut(n.what, 70)}`).join(' · '),
    'definitions: ' + D.definitions.filter(n => inDoc(n.clauses, doc)).map(n => `${n.id} ${n.term}`).join(' · '),
  ];
}

function gapBlock(k) {
  const c = D.clauses[k];
  const nbs = neighbours(k).map(x => {
    const by = citedBy.get(x) || [];
    const lab = by.length ? ` cited_by="${by.slice(0, 3).join('; ').replace(/"/g, "'")}${by.length > 3 ? ` +${by.length - 3}` : ''}"` : ' cited_by="(none)"';
    return `<chunk id="${x}" ref="${D.clauses[x].ref}"${lab}>${cut(D.clauses[x].text, NB_CHARS)}</chunk>`;
  });
  return [`<gap id="${k}" ref="${c.ref}" page="${c.page ?? ''}" section="${c.sec ?? ''}">`, `<text>${c.text}</text>`,
    '<neighbours>', ...nbs, '</neighbours>', '</gap>'].join('\n');
}

function userPrompt(doc) {
  const d = D.docs[doc], plans = plansOf(doc), gaps = gapsOf[doc];
  return [
    `<document id="${doc}" title="${d.title}" edition="${d.edition ?? ''}" effective="${d.effective ?? ''}" clause_prefix="${prefixOf(doc)}">`,
    `Plans in this document: ${plans.map(p => `${p.id} (${p.name})`).join(', ')}`,
    'Coverage cells, plan=status (C covered, K covered with a deductible or condition, N not covered):',
    ...D.coverages.map(c => `- ${c.id}: ${c.name} [${plans.map(p => `${p.id}=${(D.grants[p.id] || {})[c.id]?.s ?? '-'}`).join(', ')}]`),
    'Topics for general terms (terms[plan][topic]); listed plans already have that term:',
    ...D.topics.map(t => `- ${t.id}: ${t.name} [${plans.filter(p => (D.terms[p.id] || {})[t.id]).map(p => p.id).join(', ') || '-'}]`),
    '</document>', '',
    '<node_examples>', ...examples(doc), '</node_examples>', '',
    `<existing_nodes doc="${doc}">`, ...existing(doc), '</existing_nodes>', '',
    `<gaps count="${gaps.length}">`, ...gaps.map(gapBlock), '</gaps>', '',
    `Draft one entry per gap, in this order: ${gaps.join(', ')}.`,
  ].join('\n');
}

const SYSTEM = `You draft knowledge-graph nodes for a GraphRAG assistant over Thai motor-insurance policy wordings. A hand-curated graph links plans to coverage cells, those to detail nodes, and those to policy clauses (chunks). Some chunks are not cited by any node yet ("gaps"). For each gap chunk, decide whether the graph should get a node for it and draft that node. A human checks every draft against the policy before anything is merged, and drafts that fail mechanical checks are discarded, so precision matters more than coverage.

Node types (one per gap, in "proposal"):
- detail: a fact that hangs on one coverage cell (plan × coverage). Fields: id, kind, name (short Thai label), desc (one or two plain Thai sentences), clauses. Kinds: cond = condition that must hold for cover; ded = deductible or amount the insured pays or refunds; excl = exclusion; exc = exception to an exclusion (restores cover); why = reason a cell is not covered; note = interpretation or cross-reference; ben = entitlement, benefit or limit. attach_to.plan and attach_to.coverage are required.
- term: a general policy term not tied to one coverage, one per plan × topic. Fields: sum (Thai summary), clauses. attach_to.plan and attach_to.topic are required; the topic must be one of the listed topic ids. If no topic fits, answer none and suggest a topic in reason.
- deadline: an obligation or time limit. Fields: id, kind ("Obligation" or "Deadline"), who, when, what, clauses.
- definition: a defined term. Fields: id, term, desc, clauses.
- none: no node is warranted, e.g. boilerplate (preamble, amendment only by endorsement), a clause no node type fits, or a heading whose sub-clauses are already cited (see cited_by on the neighbours). Set node and every attach_to field to null and say why in reason.

Rules:
1. State only what the gap chunk says. Every claim in name, desc, sum, who, when, what must be backed by a quote.
2. quotes: exact substrings copied from the GAP chunk's <text> (not from neighbours; no paraphrase; keep typos). Whitespace is ignored when checking, every other character must match. Keep each quote short: a phrase or one sentence. For none, quote the words that show why, or leave the list empty.
3. node.clauses must contain the gap chunk id, and may add ids of neighbour chunks shown under that gap. Nothing else.
4. Use only the plan, coverage and topic ids listed for this document. Put a detail on the single coverage cell it most directly limits; prefer a cell whose status is not N.
5. Do not duplicate existing nodes (listed in existing_nodes and in cited_by). If the gap only repeats one, answer none and name it in reason.
6. id: snake_case, following the existing patterns: details <template>_<clause_prefix> (e.g. rent_t1), deadlines dl_* or ob_*, definitions def_*; never reuse an existing id.
7. Write name, desc, sum, who, when, what, term and reason in Thai, in the plain register of the examples. Copy amounts and numbers exactly.
8. confidence: high = the text says it plainly; medium = needs a small reading; low = interpretive.
Return exactly one entry per gap, in the given order.`;

// ---------------------------------------------------------------- output schema (structured output)
const S = { type: 'string' };
const NS = { anyOf: [{ type: 'string' }, { type: 'null' }] };
const obj = props => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props });
const CL = { type: 'array', items: S };
const schemaFor = gapIds => obj({
  drafts: {
    type: 'array', items: obj({
      gap: { type: 'string', enum: gapIds },
      quotes: { type: 'array', items: S },
      proposal: { type: 'string', enum: ['detail', 'term', 'deadline', 'definition', 'none'] },
      reason: S,
      node: {
        anyOf: [{ type: 'null' },
          obj({ id: S, kind: { type: 'string', enum: DETAIL_KINDS }, name: S, desc: S, clauses: CL }),
          obj({ sum: S, clauses: CL }),
          obj({ id: S, kind: { type: 'string', enum: ['Obligation', 'Deadline'] }, who: S, when: S, what: S, clauses: CL }),
          obj({ id: S, term: S, desc: S, clauses: CL })],
      },
      attach_to: obj({ plan: NS, coverage: NS, topic: NS }),
      confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    }),
  },
});

// ---------------------------------------------------------------- verification (deterministic)
const FIELDS = { detail: ['id', 'kind', 'name', 'desc'], term: ['sum'], deadline: ['id', 'kind', 'who', 'when', 'what'], definition: ['id', 'term', 'desc'] };
const shapeOf = n => (!n ? null : 'sum' in n ? 'term' : 'term' in n ? 'definition' : 'who' in n ? 'deadline' : 'name' in n ? 'detail' : '?');
const NODE_IDS = new Set([...Object.keys(D.details), ...['events', 'factors', 'definitions', 'deadlines', 'recovery'].flatMap(g => (D[g] || []).map(n => n.id))]);
const section = ref => (ref.split('@')[0].match(/^([a-z0-9]+_(?:s\d+|rp\d+|g|ryf?\d+))/) || [])[1] || ref;

function verify(dr, doc) {
  const problems = [], warnings = [];
  const k = dr.gap, text = sq(D.clauses[k].text), allowed = new Set([k, ...neighbours(k)]);
  const quotes = Array.isArray(dr.quotes) ? dr.quotes : [];
  quotes.forEach(q => {
    if (!sq(q)) problems.push('มี quote ว่าง');
    else if (!text.includes(sq(q))) problems.push(`quote ไม่อยู่ในข้อความของ ${k}: "${cut(q, 70)}"`);
  });
  const n = dr.node, a = dr.attach_to || {};
  if (dr.proposal === 'none') {
    if (n) problems.push('proposal เป็น none แต่มี node');
    return { problems, warnings };
  }
  if (!quotes.length) problems.push('ไม่มี quote รองรับ');
  if (shapeOf(n) !== dr.proposal) { problems.push(`รูปแบบ node (${shapeOf(n) ?? 'null'}) ไม่ตรงกับ proposal ${dr.proposal}`); return { problems, warnings }; }
  FIELDS[dr.proposal].forEach(f => { if (!flat(n[f])) problems.push(`ช่อง ${f} ว่าง`); });
  if (dr.proposal === 'detail' && !DETAIL_KINDS.includes(n.kind)) problems.push(`kind ${n.kind} ไม่มีใน details`);
  if (dr.proposal === 'deadline' && !['Obligation', 'Deadline'].includes(n.kind)) problems.push(`kind ${n.kind} ไม่มีใน deadlines`);
  const cl = Array.isArray(n.clauses) ? n.clauses : [];
  cl.forEach(c => {
    if (!D.clauses[c]) problems.push(`ไม่มี clause ${c}`);
    else if (!allowed.has(c)) problems.push(`clause ${c} ไม่ใช่ chunk ช่องว่างหรือ chunk ข้างเคียง`);
  });
  if (!cl.includes(k)) problems.push(`node ไม่ได้อ้าง ${k} จึงไม่ปิดช่องว่างนี้`);
  if (n.id && NODE_IDS.has(n.id)) problems.push(`id ${n.id} ซ้ำกับ node ที่มีอยู่`);
  const needPlan = dr.proposal === 'detail' || dr.proposal === 'term';
  const plan = a.plan ? D.plans.find(p => p.id === a.plan) : null;
  if (a.plan && !plan) problems.push(`ไม่มีแผน ${a.plan}`);
  else if (plan && plan.doc !== doc) problems.push(`แผน ${a.plan} ไม่ได้ใช้เอกสาร ${doc}`);
  else if (needPlan && !a.plan) problems.push('ไม่ได้ระบุแผน (attach_to.plan)');
  if (a.coverage && !D.coverages.some(c => c.id === a.coverage)) problems.push(`ไม่มีความคุ้มครอง ${a.coverage}`);
  if (dr.proposal === 'detail' && !a.coverage) problems.push('ไม่ได้ระบุความคุ้มครอง (attach_to.coverage)');
  if (a.topic && !D.topics.some(t => t.id === a.topic)) problems.push(`ไม่มีหัวข้อ ${a.topic}`);
  if (dr.proposal === 'term' && !a.topic) problems.push('ไม่ได้ระบุหัวข้อ (attach_to.topic)');
  // warnings: things a reviewer must decide, not errors in the draft
  if (dr.proposal === 'detail' && plan && plan.doc === doc && a.coverage) {
    const cell = (D.grants[a.plan] || {})[a.coverage];
    if (cell && cell.s === 'N') warnings.push(`ช่อง ${a.plan}/${a.coverage} เป็น N (ไม่คุ้มครอง)`);
  }
  if (dr.proposal === 'term' && plan && plan.doc === doc && a.topic) {
    if (!D.terms[a.plan]) warnings.push(`แผน ${a.plan} ยังไม่มี terms เลย ต้องเพิ่ม out["${a.plan}"] ใน graph.terms()`);
    else if (D.terms[a.plan][a.topic]) warnings.push(`มี terms["${a.plan}"]["${a.topic}"] อยู่แล้ว (อ้าง ${D.terms[a.plan][a.topic].clauses.join(', ')}): ถ้ารับ ให้รวมเข้ากับของเดิม`);
  }
  const label = n.name || n.term;
  if (label) {
    const same = Object.entries(D.details).filter(([, d]) => d.name === label && inDoc(d.clauses, doc)).map(([id]) => id)
      .concat(D.definitions.filter(x => x.term === label).map(x => x.id));
    if (same.length) warnings.push(`ชื่อซ้ำกับ node ที่มีอยู่: ${same.join(', ')}`);
  }
  return { problems, warnings };
}

// ---------------------------------------------------------------- Python snippets in the style of graph.py / graph_ext.py
const py = s => {
  s = String(s ?? '');
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  return q + s.replace(/\\/g, '\\\\').replace(new RegExp(q, 'g'), '\\' + q).replace(/\n/g, '\\n').replace(/\r/g, '\\r') + q;
};
// an id the model wrote, inside a Python comment: a line break in it would end the comment
const word = s => String(s ?? '').replace(/[^\w.-]+/g, '_');
const partsOf = b => (D.clauses[b] ? [b] : Object.keys(D.clauses).filter(k => base(k) === b));
// build_data resolves a plain id to the first part of a split clause, so a later part needs "base@phrase"
function pyRef(c, quotes) {
  if (!D.clauses[c] || base(c) === c) return c;
  const b = base(c), t = flat(D.clauses[c].text);
  for (const ph of [...quotes, ...[20, 30, 45, 60].map(n => t.slice(0, n))]) {
    const hit = partsOf(b).filter(k => sq(D.clauses[k].text).includes(sq(ph)));
    if (sq(ph) && hit[0] === c) return `${b}@${flat(ph)}`;
  }
  return c;
}
const pyRefs = (n, quotes) => '[' + (n.clauses || []).map(c => `{'plans': None, 'ref': ${py(pyRef(c, quotes))}}`).join(',\n           ') + ']';

function attachComment(dr, doc) {
  const n = dr.node, a = { plan: word((dr.attach_to || {}).plan), coverage: word((dr.attach_to || {}).coverage) };
  if (doc === 'CMI') return [`# graph_ext.CMI_NODES · cmi_grants() แขวน node ใหม่ที่ช่อง bi ให้เอง (attach_to: ${a.plan}/${a.coverage})`];
  const secs = new Set((n.clauses || []).map(section));
  const cells = plansOf(doc).flatMap(pl => Object.entries(D.grants[pl.id] || {})
    .filter(([, cell]) => cell.s !== 'N' && cell.clauses.some(r => secs.has(section(r)))).map(([cov]) => `${pl.id}/${cov}`));
  const out = [`# graph_ext.NEW_DETAILS · attach_to: ${a.plan}/${a.coverage}`,
    `# attach() แขวนตาม section ของ ref: ${cells.length ? cells.join(', ') : '(ไม่มีช่องที่ section ตรง ต้องเพิ่มใน grants เอง)'}`];
  if (cells.length && !cells.includes(`${a.plan}/${a.coverage}`)) out.push(`# ช่อง ${a.plan}/${a.coverage} ไม่อยู่ในรายการข้างบน ต้องเพิ่มใน grants เอง`);
  else if (cells.length > 1) out.push(`# ถ้าข้อนี้ใช้กับช่อง ${a.plan}/${a.coverage} เท่านั้น ให้เพิ่ม COV_LIMIT[${py(n.id)}] = [${py(a.coverage)}] มิฉะนั้นจะแขวนทุกช่องข้างบน`);
  return out;
}

function pySnippet(dr, doc) {
  const n = dr.node, q = dr.quotes || [], a = dr.attach_to || {}, p = prefixOf(doc);
  if (!n || shapeOf(n) !== dr.proposal) return null;
  if (dr.proposal === 'detail') {
    const head = doc === 'CMI'
      ? [`{'id': ${py(n.id)},`, `  'kind': ${py(n.kind)},`]
      : [`{'id': ${py(n.id)},`, `  'plans': [${py(p)}],`, `  'kind': ${py(n.kind)},`];
    return [...attachComment(dr, doc), ...head, `  'name': ${py(n.name)},`, ...(doc === 'CMI' ? [] : [`  'tech': ${py(TECH[n.kind] || 'Note')},`]),
      `  'desc': ${py(n.desc)},`, `  'refs': ${pyRefs(n, q)}},`].join('\n');
  }
  if (dr.proposal === 'term') {
    return [`# graph.terms() · out[${py(a.plan)}][${py(a.topic)}]`,
      `${py(a.topic)}: t(${[py(n.sum), ...(n.clauses || []).map(c => py(pyRef(c, q)))].join(', ')}),`].join('\n');
  }
  if (dr.proposal === 'deadline') {
    return ['# graph_ext.DEADLINES', `{'id': ${py(n.id)},`, `  'kind': ${py(n.kind)},`, `  'who': ${py(n.who)},`, `  'when': ${py(n.when)},`,
      `  'what': ${py(n.what)},`, `  'refs': ${pyRefs(n, q)}},`].join('\n');
  }
  return ['# graph_ext.DEFS', `{'id': ${py(n.id)},`, `  'term': ${py(n.term)},`, `  'refs': ${pyRefs(n, q)},`, `  'desc': ${py(n.desc)}},`].join('\n');
}

// ---------------------------------------------------------------- cost
const isThai = ch => ch >= '฀' && ch <= '๿';
// rough; CAL calibrated on the CMI run (estimate 12.7K, actual 14.4K input tokens). The real run prints actual tokens.
const TH_PER_TOKEN = 1.0, OTHER_PER_TOKEN = 3.0, CAL = 1.15;
const estTokens = s => { let th = 0; for (const ch of s) if (isThai(ch)) th++; return Math.round(CAL * (th / TH_PER_TOKEN + (s.length - th) / OTHER_PER_TOKEN)); };
const cost = u => { const pr = priceFor((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0));
  return ((u.input_tokens || 0) * pr.in + (u.output_tokens || 0) * pr.out
    + (u.cache_creation_input_tokens || 0) * pr.cacheWrite + (u.cache_read_input_tokens || 0) * pr.cacheRead) / 1e6; };
const $ = x => 'US$' + x.toFixed(3);

// ---------------------------------------------------------------- self-test of the checks (--selftest, no API call)
if (args.includes('--selftest')) {
  const k = 'cmi_g_1', nb = neighbours(k)[0], text = D.clauses[k].text;
  const good = { gap: k, proposal: 'term', reason: '', quotes: [text.slice(10, 50).replace(/ /g, '  ')], node: { sum: 'x', clauses: [k] },
    attach_to: { plan: 'cmi', coverage: null, topic: 'pay' }, confidence: 'high' };
  const cases = [
    ['ร่างที่ถูก (quote ต่างแค่ช่องว่าง)', good, true],
    ['quote ที่แต่งขึ้น', { ...good, quotes: ['บริษัทจะจ่ายทุกกรณี'] }, false],
    ['quote จาก chunk ข้างเคียง', { ...good, quotes: [D.clauses[nb].text.slice(0, 40)] }, false],
    ['อ้าง clause ที่ไม่ใช่ข้างเคียง', { ...good, node: { sum: 'x', clauses: [k, 'cmi_g_18_1'] } }, false],
    ['ไม่ได้อ้าง chunk ช่องว่าง', { ...good, node: { sum: 'x', clauses: [nb] } }, false],
    ['หัวข้อที่ไม่มี', { ...good, attach_to: { plan: 'cmi', coverage: null, topic: 'interpret' } }, false],
    ['แผนของเอกสารอื่น', { ...good, attach_to: { plan: 'p1', coverage: null, topic: 'pay' } }, false],
    ['detail kind ผิด', { ...good, proposal: 'detail', node: { id: 'x_cmi', kind: 'foo', name: 'a', desc: 'b', clauses: [k] }, attach_to: { plan: 'cmi', coverage: 'bi', topic: null } }, false],
    ['id ซ้ำ', { ...good, proposal: 'definition', node: { id: 'def_company', term: 'a', desc: 'b', clauses: [k] } }, false],
    ['รูปแบบ node ไม่ตรง proposal', { ...good, proposal: 'deadline' }, false],
    ['none ที่มี node', { ...good, proposal: 'none' }, false],
  ];
  let bad = 0;
  for (const [name, dr, want] of cases) {
    const { problems } = verify(dr, 'CMI'), ok = !problems.length === want;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${problems.length ? ': ' + problems.join(' / ') : ''}`);
  }
  // a later part of a split clause must resolve back to itself under build_data's rule (first part containing the phrase)
  for (const c of ['t1_s1_7_2_p3', 'cmi_g_6_4_p2', 'ev1_s3_2_3_p6']) {
    const r = pyRef(c, []), [b, ph] = r.split('@'), hit = ph ? partsOf(b).filter(x => sq(D.clauses[x].text).includes(sq(ph))) : [];
    if (hit[0] !== c) bad++;
    console.log(`${hit[0] === c ? 'ok  ' : 'FAIL'} pyRef ${c} -> ${r}`);
  }
  process.exit(bad ? 1 : 0);
}

// ---------------------------------------------------------------- dry run
const prompts = Object.fromEntries(RUN_DOCS.map(doc => [doc, userPrompt(doc)]));
const sysTok = estTokens(SYSTEM) + 600;   // + the JSON schema the API adds for structured output
const plan = RUN_DOCS.map(doc => {
  const inTok = sysTok + estTokens(prompts[doc]), outExp = 1500 + 500 * gapsOf[doc].length;   // CMI: 2.9K for 5 gaps (effort medium)
  return { doc, gaps: gapsOf[doc].length, chars: prompts[doc].length + SYSTEM.length, inTok, outExp,
    exp: (inTok * priceFor(inTok).in + outExp * priceFor(inTok).out) / 1e6, worst: (inTok * priceFor(inTok).in + MAX_TOKENS * priceFor(inTok).out) / 1e6 };
});
const sum = f => plan.reduce((a, r) => a + r[f], 0);
console.log(`ช่องว่างจริง ${ourTotal} (ตรงกับ gap_report.mjs) · เอกสารที่จะรัน: ${RUN_DOCS.join(', ')} · ${MODEL} effort=${EFFORT}`);
if (DRY) {
  plan.forEach(r => console.log(`${r.doc.padEnd(5)} gaps ${String(r.gaps).padStart(2)} · prompt ${String(r.chars).padStart(6)} ตัวอักษร ≈ ${String(r.inTok).padStart(6)} tokens · คาด ${$(r.exp)} (สูงสุด ${$(r.worst)})`));
  console.log(`รวม ${plan.length} calls · gaps ${sum('gaps')} · input ≈ ${sum('inTok')} tokens · คาด ${$(sum('exp'))} · สูงสุด ${$(sum('worst'))} (งบ ${$(BUDGET)})`);
  if (DOC) console.log('\n----- system -----\n' + SYSTEM + '\n\n----- user -----\n' + prompts[DOC]);
  process.exit(0);
}

// ---------------------------------------------------------------- API calls, one per document (--recheck: the saved drafts)
const prev = existsSync(OUT_JSON) ? JSON.parse(readFileSync(OUT_JSON, 'utf8')) : null;
const results = {};   // doc -> { drafts, run }
if (RECHECK) {
  if (!prev) { console.error('ยังไม่มี out/reports/gap_drafts.json ให้ตรวจซ้ำ'); process.exit(2); }
  for (const doc of RUN_DOCS.filter(d => prev.runs && prev.runs[d])) {
    results[doc] = { run: prev.runs[doc], drafts: prev.drafts.filter(e => e.doc === doc && e.proposal)
      .map(({ gap, quotes, proposal, reason, node, attach_to, confidence }) => ({ gap, quotes, proposal, reason, node, attach_to, confidence })) };
  }
}
const client = RECHECK ? null : new Anthropic();
let spent = 0, failed = null;
const tot = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
for (const r of RECHECK ? [] : plan) {
  if (spent + r.worst > BUDGET) { failed = `หยุดก่อน ${r.doc}: ใช้ไป ${$(spent)} + กรณีแย่สุดของ call ถัดไป ${$(r.worst)} เกินงบ ${$(BUDGET)}`; break; }
  const t0 = Date.now();
  process.stdout.write(`${r.doc.padEnd(5)} ${r.gaps} gaps … `);
  let msg;
  try {
    const stream = client.beta.messages.stream({
      model: MODEL, max_tokens: MAX_TOKENS,
      ...(FALLBACK ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
      thinking: { type: 'adaptive' },
      output_config: { effort: EFFORT, format: betaJSONSchemaOutputFormat(schemaFor(gapsOf[r.doc])) },
      system: SYSTEM,
      messages: [{ role: 'user', content: prompts[r.doc] }],
    });
    msg = await stream.finalMessage();
  } catch (err) {
    console.log('ล้มเหลว');
    failed = err instanceof Anthropic.APIError
      ? `${r.doc}: ${err.constructor.name}${err.status ? ' ' + err.status : ''}: ${err.message}`
      : `${r.doc}: ${err && err.message ? err.message : err}`;
    break;
  }
  const u = msg.usage || {};
  Object.keys(tot).forEach(f => { tot[f] += u[f] || 0; });
  const c = cost(u);
  spent += c;
  const fallback = (u.iterations || []).some(e => e.type === 'fallback_message');
  const run = { at: new Date().toISOString(), model: msg.model, fallback, stop_reason: msg.stop_reason, seconds: Math.round((Date.now() - t0) / 1000),
    usage: { input_tokens: u.input_tokens, output_tokens: u.output_tokens, cache_creation_input_tokens: u.cache_creation_input_tokens, cache_read_input_tokens: u.cache_read_input_tokens },
    cost_usd: +c.toFixed(4) };
  let parsed = msg.parsed_output;
  if (!parsed && msg.stop_reason === 'end_turn') {
    const txt = (msg.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    try { parsed = JSON.parse(txt); } catch { parsed = null; }
  }
  if (!parsed || !Array.isArray(parsed.drafts)) {
    run.error = msg.stop_reason === 'refusal' ? `refusal (${msg.stop_details?.category ?? '-'})`
      : msg.stop_reason === 'max_tokens' ? `ตัดที่ max_tokens ${MAX_TOKENS}` : 'อ่านผลลัพธ์ JSON ไม่ได้';
  }
  results[r.doc] = { drafts: parsed && Array.isArray(parsed.drafts) ? parsed.drafts : [], run };
  console.log(`${run.seconds}s · in ${u.input_tokens} · out ${u.output_tokens} · ${$(c)}${fallback ? ` · ตอบโดย fallback ${msg.model}` : ''}${run.error ? ' · ' + run.error : ''}`);
}

// ---------------------------------------------------------------- verify, merge, write
const entries = [];
for (const [doc, { drafts, run }] of Object.entries(results)) {
  for (const k of gapsOf[doc]) {
    const c = D.clauses[k], dr = drafts.find(x => x.gap === k);
    const row = { doc, gap: k, ref: c.ref, page: c.page ?? null, text: flat(c.text) };
    if (!dr) { entries.push({ ...row, proposal: null, verified: false, problems: [run.error || 'โมเดลไม่ได้ตอบ gap นี้'], warnings: [] }); continue; }
    const { problems, warnings } = verify(dr, doc);
    entries.push({ ...row, proposal: dr.proposal, reason: dr.reason, node: dr.node, attach_to: dr.attach_to, quotes: dr.quotes,
      confidence: dr.confidence, verified: !problems.length, problems, warnings, python: pySnippet(dr, doc) });
  }
  const extra = drafts.filter(x => !gapsOf[doc].includes(x.gap) || drafts.filter(y => y.gap === x.gap).length > 1);
  if (extra.length) run.note = `มีคำตอบเกินหรือซ้ำ ${extra.length} รายการ (ใช้รายการแรกของแต่ละ gap)`;
}

mkdirSync(new URL('../out/reports/', import.meta.url), { recursive: true });
const done = new Set(Object.keys(results));
const out = {
  note: 'ร่างจาก LLM สำหรับคนตรวจ ไม่ได้ merge เข้ากราฟ ต้องตรวจกับถ้อยคำในกรมธรรม์ก่อนนำไปใช้',
  generated: new Date().toISOString(), data_built: D.meta.built, model: MODEL, effort: RECHECK && prev.effort ? prev.effort : EFFORT, gap_summary: summary,
  runs: { ...(prev && prev.runs ? Object.fromEntries(Object.entries(prev.runs).filter(([d]) => !done.has(d))) : {}),
    ...Object.fromEntries(Object.entries(results).map(([d, x]) => [d, x.run])) },
  drafts: [...(prev && prev.drafts ? prev.drafts.filter(e => !done.has(e.doc)) : []), ...entries]
    .sort((a, b) => DOCS.indexOf(a.doc) - DOCS.indexOf(b.doc) || keysOf[a.doc].indexOf(a.gap) - keysOf[b.doc].indexOf(b.gap)),
};
// the same wording in several documents should become one {p} template: flag groups whose drafts disagree
const sig = e => (e.proposal && e.proposal !== 'none' && e.node
  ? [e.proposal, e.node.kind, (e.node.id || '').replace(/_[a-z0-9]+$/, ''), e.attach_to && (e.attach_to.coverage || e.attach_to.topic)].filter(Boolean).join(' ')
  : e.proposal || 'ไม่มีคำตอบ');
const byText = new Map();
out.drafts.forEach(e => { const t = sq(e.text); if (!byText.has(t)) byText.set(t, []); byText.get(t).push(e); });
out.drafts.forEach(e => {
  const grp = byText.get(sq(e.text));
  e.same_text = new Set(grp.map(sig)).size > 1 ? grp.filter(x => x !== e).map(x => `${x.gap}: ${sig(x)}`) : [];
});
writeFileSync(OUT_JSON, JSON.stringify(out, null, 1) + '\n');
writeFileSync(OUT_MD, renderMd(out));

function renderMd(o) {
  const CONF = { high: 'สูง', medium: 'กลาง', low: 'ต่ำ' };
  const TYPES = ['detail', 'term', 'deadline', 'definition', 'none'];
  const all = o.drafts, docs = DOCS.filter(d => all.some(e => e.doc === d));
  const cnt = (rows, f) => rows.filter(f).length;
  const runCost = Object.values(o.runs).reduce((a, r) => a + (r.cost_usd || 0), 0);
  const L = ['# ร่าง node ปิดช่องว่างในกราฟ (ร่างจาก LLM ต้องตรวจก่อน merge)', '',
    `> **ทุกรายการในไฟล์นี้เป็นร่างที่ LLM (\`${o.model}\`) เขียน ยังไม่มีคนตรวจ** ต้องเทียบกับถ้อยคำในกรมธรรม์ (PDF ใน \`doc/\`) ทีละข้อก่อนนำไปใส่ \`ingest/knowledge/graph.py\` / \`ingest/knowledge/graph_ext.py\` แล้วรัน \`build_data.py\` ให้ตรวจ reference อีกครั้ง`,
    '> "ผ่านการตรวจอัตโนมัติ" แปลว่า quote ทุกอันเป็นข้อความที่มีอยู่จริงใน chunk, node อ้าง chunk ที่เป็นช่องว่าง และ id ของแผน ความคุ้มครอง หัวข้อมีอยู่จริง **ไม่ได้แปลว่าสรุปถูกหรือครบ**', '',
    `สร้างโดย \`node --env-file=.env tools/draft_gaps.mjs\` · data.js ${o.data_built} · ${o.model} effort ${o.effort} · ค่า API รวม ${$(runCost)}`,
    `gap_report: ${o.gap_summary}`, '',
    '| เอกสาร | ช่องว่าง | detail | term | deadline | definition | none | ผ่าน | ไม่ผ่าน |', '|---|---|---|---|---|---|---|---|---|',
    ...docs.map(d => { const r = all.filter(e => e.doc === d);
      return `| ${d} ${D.docs[d].title} | ${r.length} | ${TYPES.map(t => cnt(r, e => e.proposal === t)).join(' | ')} | ${cnt(r, e => e.verified)} | ${cnt(r, e => !e.verified)} |`; }),
    `| รวม | ${all.length} | ${TYPES.map(t => cnt(all, e => e.proposal === t)).join(' | ')} | ${cnt(all, e => e.verified)} | ${cnt(all, e => !e.verified)} |`, '',
    'วิธีใช้: ติ๊กหนึ่งช่องต่อรายการ "รับ" = นำ snippet ไปใส่ได้ตามนั้น · "แก้" = เนื้อหาควรมี node แต่ต้องแก้ข้อความ/ที่แนบ · "ไม่รับ" = ไม่ควรมี node นี้ (สำหรับ none: "รับ" = เห็นด้วยว่าไม่ต้องมี node)',
    'ข้อสังเกต: ข้อเดียวกันมักซ้ำในหลายเล่ม (เช่น ข้อ 6 การแก้ไข, ข้อ 11 การตีความ) ถ้ารับ ควรเขียนเป็น template `{p}` ใน graph_ext ครั้งเดียว · เล่ม T4SG ข้อ 0–16 เหมือน T4 ทุกตัวอักษร และ `graph_ext._mirror_t4()` สร้างคู่ของ T4SG ให้เอง จึงไม่ต้องรับร่าง T4SG ซ้ำกับ T4', ''];
  const card = (e, withProblems) => {
    const head = `#### \`${e.gap}\` · ${e.ref} · หน้า ${e.page ?? '-'} · ${e.proposal ?? 'ไม่มีคำตอบ'}${e.confidence ? ` · ความมั่นใจ ${CONF[e.confidence] || e.confidence}` : ''}`;
    const a = e.attach_to || {}, at = [a.plan && `แผน \`${word(a.plan)}\``, a.coverage && `ความคุ้มครอง \`${word(a.coverage)}\` (${(D.coverages.find(c => c.id === a.coverage) || {}).name ?? '?'})`,
      a.topic && `หัวข้อ \`${word(a.topic)}\` (${(D.topics.find(t => t.id === a.topic) || {}).name ?? '?'})`].filter(Boolean).join(' · ');
    return [head, '', `> ${cut(e.text, 320)}`, '',
      ...(withProblems && e.problems.length ? ['**ไม่ผ่านเพราะ:**', ...e.problems.map(p => `- ${md(p)}`), ''] : []),
      ...(e.reason ? [`**เหตุผล:** ${md(e.reason)}`, ''] : []),
      ...(at ? [`**แนบที่:** ${at}`, ''] : []),
      ...(e.python ? ['```python', e.python, '```', ''] : []),
      ...(e.quotes && e.quotes.length ? ['**quote จากเล่ม:**', ...e.quotes.map(q => `- "${flat(q)}"`), ''] : []),
      ...(e.warnings && e.warnings.length ? ['**ข้อสังเกต:**', ...e.warnings.map(w => `- ${w}`), ''] : []),
      ...(e.same_text && e.same_text.length ? [`**ข้อความเดียวกันในเล่มอื่นได้ร่างต่างจากนี้ (${sig(e)})** ควรเลือกแบบเดียวแล้วเขียนเป็น template \`{p}\`:`,
        ...e.same_text.map(s => `- ${s}`), ''] : []),
      '- [ ] รับ', '- [ ] แก้', '- [ ] ไม่รับ', ''];
  };
  for (const d of docs) {
    const r = all.filter(e => e.doc === d), run = o.runs[d] || {};
    L.push(`## ${d} · ${D.docs[d].title}`, '',
      `ช่องว่างจริง ${r.length} · เสนอ node ${cnt(r, e => e.verified && e.proposal !== 'none')} · ไม่เสนอ ${cnt(r, e => e.verified && e.proposal === 'none')} · ไม่ผ่านการตรวจ ${cnt(r, e => !e.verified)}`
      + (run.at ? ` · รันเมื่อ ${run.at.slice(0, 16).replace('T', ' ')} UTC · ${run.model}${run.fallback ? ' (fallback)' : ''} · ${$(run.cost_usd || 0)}` : ''), '');
    const ok = r.filter(e => e.verified && e.proposal !== 'none'), none = r.filter(e => e.verified && e.proposal === 'none');
    if (ok.length) L.push('### เสนอ node (ผ่านการตรวจอัตโนมัติ)', '', ...ok.flatMap(e => card(e, false)));
    if (none.length) L.push('### ไม่เสนอ node', '', ...none.flatMap(e => card(e, false)));
  }
  const bad = all.filter(e => !e.verified);
  L.push('---', '', '## ร่างที่ไม่ผ่านการตรวจอัตโนมัติ', '', bad.length ? 'อย่านำไปใส่ตามนี้ แต่อาจใช้เป็นจุดตั้งต้นได้หลังแก้ตามเหตุที่ไม่ผ่าน' : '(ไม่มี)', '');
  for (const d of docs) {
    const r = bad.filter(e => e.doc === d);
    if (r.length) L.push(`### ${d} · ${D.docs[d].title}`, '', ...r.flatMap(e => card(e, true)));
  }
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------- summary
const mine = entries;
const by = t => mine.filter(e => e.proposal === t).length;
console.log(`\nประมวลผล ${mine.length} gaps ใน ${Object.keys(results).length} เอกสาร · detail ${by('detail')} · term ${by('term')} · deadline ${by('deadline')} · definition ${by('definition')} · none ${by('none')}`
  + `${mine.some(e => !e.proposal) ? ` · ไม่มีคำตอบ ${mine.filter(e => !e.proposal).length}` : ''}`);
console.log(`ผ่านการตรวจ ${mine.filter(e => e.verified).length} · ไม่ผ่าน ${mine.filter(e => !e.verified).length}`);
if (RECHECK) { console.log('ตรวจซ้ำจากร่างที่บันทึกไว้ ไม่ได้เรียก API · ไฟล์ out/reports/gap_drafts.json, out/reports/gap_drafts.md'); process.exit(0); }
console.log(`tokens: input ${tot.input_tokens} · output ${tot.output_tokens} (รวม thinking) · cache write ${tot.cache_creation_input_tokens} · cache read ${tot.cache_read_input_tokens}`);
console.log(`ค่าใช้จ่ายโดยประมาณ ${$(spent)} (ราคา ${MODEL}: in $${PRICE.in}/M, out $${PRICE.out}/M) · ไฟล์ out/reports/gap_drafts.json, out/reports/gap_drafts.md`);
if (failed) { console.error('\nหยุด: ' + failed); process.exit(1); }
