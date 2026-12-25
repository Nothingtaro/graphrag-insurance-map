// M1 + M2: retrieval and entity-linking metrics on the page's own code.
//   node ingest/eval_retrieval.mjs                  M1: Recall@1/5/10 and MRR@10 of the text search on
//                                                   ingest/eval/retrieval.json for every config in CONFIGS, writes
//                                                   ingest/out/eval_retrieval.md
//   node ingest/eval_retrieval.mjs --config base    list the misses of another config (default DEFAULT_CONFIG)
//   node ingest/eval_retrieval.mjs --paraphrase     M2: router labels on ingest/eval/paraphrase.json against `expect`,
//                                                   plus B1 (nodeSearch) variants, writes ingest/out/eval_paraphrase.md
//   node ingest/eval_retrieval.mjs --context        D1 on M1: what build() puts in front of the model for each query,
//                                                   with and without subgraph pruning (gold citable / gold sent with its
//                                                   text / context size), writes ingest/out/eval_context.md
//   --json                                          print a machine-readable summary on stdout instead of the text one
// Exits 2 when a gold clause, plan, source question or expected node id does not exist (like eval_route.mjs).
//
// Scoring (M1): a query is a hit at k when one of its gold clauses is among the first k hits; a gold id matches its own
// parts (t1_s1_7_2 matches t1_s1_7_2_p4), the same rule as eval_route.mjs. MRR@10 = mean of 1/rank of the first gold
// hit in the top 10 (0 when none). all@10 = every gold clause is in the top 10.
// Modes: filtered = BM25 limited to the documents of the plans the router finds and the corpus-only documents that go
// with them (what build() does; all documents when it finds none), global = all documents, oracle = the documents that
// hold the query's gold clauses (separates router errors from ranking errors).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
const js = new URL('../public/js/', import.meta.url);
const D = new Function(readFileSync(new URL('data.js', js), 'utf8') + ';return DATA')();
const R = new Function(readFileSync(new URL('route.js', js), 'utf8') + ';return makeRouter')()(D);
const load = (f, name) => existsSync(new URL(f, js)) ? new Function(readFileSync(new URL(f, js), 'utf8') + ';return ' + name)() : null;
const mkSearch = load('search.js', 'makeSearch');
const mkRules = load('rules.js', 'makeRules');
const mkContext = load('context.js', 'makeContext');
const readJson = f => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));

// Search configurations to compare. opts go to makeSearch(D, opts); undefined = the page's defaults (app.js calls
// makeSearch(D)). Add a line to compare a new option.
const CONFIGS = [
  { id: 'base', label: 'BM25 เดิม (QX, ไม่มีหัวข้อ)', opts: { headers: false, expand: 'qx' } },
  { id: 'none', label: 'ไม่ขยายคำเลย', opts: { headers: false, expand: 'none' } },
  { id: 'a1', label: '+A1 หัวข้อข้อ', opts: { headers: true, expand: 'qx' } },
  { id: 'a1s', label: '+A1 หัวข้อข้อ+หมวด', opts: { headers: 'section', expand: 'qx' } },
  { id: 'b2', label: '+B2 ขยายคำจากกราฟ', opts: { headers: false, expand: 'graph' } },
  { id: 'a1b2', label: '+A1 +B2', opts: { headers: true, expand: 'graph' } },
  { id: 'a1b2s', label: '+A1 +B2 +stopword ประกัน/ไม่/รถ/เอง', opts: { headers: true, expand: 'graph', stop: ['ประกัน', 'ไม่', 'รถ', 'เอง'] } },
  { id: 'a1sb2', label: '+A1 หัวข้อข้อ+หมวด +B2', opts: { headers: 'section', expand: 'graph' } },
  { id: 'prod', label: 'ค่าตั้งต้นของหน้าเว็บ', opts: undefined },
];
const DEFAULT_CONFIG = 'prod';
const MODES = [['filtered', 'กรองตามแผนที่ router จับ'], ['global', 'ทุกเอกสาร'], ['oracle', 'เอกสารของแผนที่ถูกต้อง']];
const KS = [1, 5, 10];

const args = process.argv.slice(2);
const argOf = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const asJson = args.includes('--json');
const out = asJson ? () => {} : (...a) => console.log(...a);
const today = new Date().toISOString().slice(0, 10);
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '-';
const f2 = x => x.toFixed(2);
const cell = s => String(s).replace(/\|/g, '/').replace(/\n/g, ' ');
const write = (name, lines) => { mkdirSync(new URL('out/', import.meta.url), { recursive: true }); writeFileSync(new URL('out/' + name, import.meta.url), lines.join('\n') + '\n'); };

// ---------- validation (both files, every run) ----------
const same = (hit, id) => hit === id || hit.startsWith(id + '_p');
const CK = Object.keys(D.clauses);
const known = id => CK.some(k => same(k, id));
const planOf = id => D.plans.find(p => p.id === id);
// the documents of the plans, and the corpus-only documents that go with them (the rule context.js searchChunks uses:
// those are searched too, but their hits only come after the plan's own top 5)
const SHARED = ((D.meta || {}).corpus_only || []).filter(k => D.docs[k]);
const docsOfPlans = ps => [...new Set(ps.map(planOf).filter(Boolean).map(p => p.doc))];
const sharedWith = ds => SHARED.filter(k => !ds.includes(k) && (!D.docs[k].with || D.docs[k].with.some(d => ds.includes(d))));
const scopeOfPlans = ps => { const ds = docsOfPlans(ps); return ds.length ? [...ds, ...sharedWith(ds)] : ds; };
const RQ = readJson('eval/retrieval.json').queries;
const PQ = readJson('eval/paraphrase.json').items;
const E1 = readJson('eval/questions.json').questions;
const bad = [];
const dup = (list, what) => { const seen = new Set(); list.forEach(x => { if (seen.has(x.id)) bad.push(`${what}: id ซ้ำ ${x.id}`); seen.add(x.id); }); };
dup(RQ, 'retrieval'); dup(PQ, 'paraphrase');
RQ.forEach(q => {
  if (!q.q || !Array.isArray(q.gold) || !q.gold.length) bad.push(`${q.id}: ไม่มี q หรือ gold`);
  if (q.plan && !planOf(q.plan)) bad.push(`${q.id}: ไม่มีแผน ${q.plan}`);
  (q.gold || []).forEach(id => {
    if (!known(id)) bad.push(`${q.id}: ไม่มี clause ${id}`);
    // gold sits in the plan's document, or in a corpus-only document that goes with it (the 46/2567 endorsements)
    else if (q.plan && planOf(q.plan) && !CK.some(k => same(k, id) && scopeOfPlans([q.plan]).includes(D.clauses[k].doc))) bad.push(`${q.id}: ${id} ไม่อยู่ในเอกสารของแผน ${q.plan}`);
  });
});
const NODE_SETS = { plans: D.plans, covs: D.coverages, topics: D.topics || [], events: D.events || [], factors: D.factors || [], definitions: D.definitions || [] };
const LABELS = Object.keys(NODE_SETS);
PQ.forEach(p => {
  if (!E1.some(q => q.id === p.source)) bad.push(`${p.id}: ไม่มีคำถามต้นทาง ${p.source} ใน questions.json`);
  if (!p.q || !p.expect) bad.push(`${p.id}: ไม่มี q หรือ expect`);
  [...Object.entries(p.expect || {}), ...Object.entries(p.also || {})].forEach(([t, ids]) => {
    if (!NODE_SETS[t]) return bad.push(`${p.id}: ไม่รู้จักป้ายชนิด ${t}`);
    ids.forEach(id => { if (!NODE_SETS[t].some(n => n.id === id)) bad.push(`${p.id}: ไม่มี ${t} ${id}`); });
  });
});
if (bad.length) { console.error(bad.join('\n')); process.exit(2); }

const ids = xs => (xs || []).map(x => typeof x === 'string' ? x : x.id);
const partNo = k => { const m = /_p(\d+)$/.exec(k); return m ? +m[1] : 1; };
// the chunk(s) a gold id stands for: itself, or all its parts when it names an unsplit base id
const goldPart2 = q => q.gold.every(id => CK.filter(k => same(k, id)).every(k => partNo(k) >= 2));
// oracle scope: the documents that hold the gold clauses
const docsOfQuery = q => [...new Set(q.gold.map(id => D.clauses[CK.find(k => same(k, id))].doc))];
const refOf = k => { const c = D.clauses[k]; return c ? `${c.doc} ${c.ref}${partNo(k) > 1 || /_p1$/.test(k) ? ' ส่วนที่ ' + partNo(k) : ''}` : k; };

if (args.includes('--paraphrase')) paraphrase(); else if (args.includes('--context')) context(); else retrieval();

// ---------- M1 ----------
function retrieval() {
  const routed = RQ.map(q => { const r = R.route(q.q); const docs = docsOfPlans(r.plans);
    return { r, docs: docs.length ? docs : null, shared: docs.length ? sharedWith(docs) : [] }; });
  // filtered = what searchChunks returns (the plan's top 5, then up to 3 shared hits), then the plan's next hits up to 10
  const filteredHits = (S, q, i) => {
    const { docs, shared } = routed[i], own = docs || Object.keys(D.docs).filter(k => !SHARED.includes(k));
    const first = S.bm25(q.q, { docs: docs ? [...docs, ...shared] : null, shared: docs ? shared : SHARED, top: 5 }).hits.map(h => h.k);
    return [...first, ...S.bm25(q.q, { docs: own, top: 10 }).hits.map(h => h.k).filter(k => !first.includes(k))].slice(0, 10);
  };
  const runs = CONFIGS.map(cfg => {
    const S = mkSearch(D, cfg.opts);
    const per = RQ.map((q, i) => {
      const scope = { filtered: routed[i].docs, global: null, oracle: docsOfQuery(q) };
      const m = {};
      MODES.forEach(([mode]) => {
        const hits = mode === 'filtered' ? filteredHits(S, q, i) : S.bm25(q.q, { docs: scope[mode], top: 10 }).hits.map(h => h.k);
        const rank = hits.findIndex(k => q.gold.some(id => same(k, id))) + 1;
        const all = q.gold.every(id => hits.some(k => same(k, id)));
        m[mode] = { hits, rank, all };
      });
      return m;
    });
    return { cfg, per };
  });
  const score = (per, mode, keep) => {
    const rows = per.filter((_, i) => !keep || keep(RQ[i]));
    const n = rows.length;
    const r = { n };
    KS.forEach(k => { r['r' + k] = rows.filter(x => x[mode].rank && x[mode].rank <= k).length / (n || 1); });
    r.mrr = rows.reduce((a, x) => a + (x[mode].rank ? 1 / x[mode].rank : 0), 0) / (n || 1);
    r.all10 = rows.filter(x => x[mode].all).length / (n || 1);
    return r;
  };
  const metricCells = s => [...KS.map(k => pct(s['r' + k] * s.n, s.n)), f2(s.mrr), pct(s.all10 * s.n, s.n)];
  const part2 = q => goldPart2(q);
  const nPart2 = RQ.filter(part2).length;
  const summary = runs.map(({ cfg, per }) => ({ id: cfg.id, label: cfg.label,
    ...Object.fromEntries(MODES.map(([mode]) => [mode, score(per, mode)])),
    part2: score(per, 'filtered', part2), part1: score(per, 'filtered', q => !part2(q)) }));

  const pick = argOf('--config') || DEFAULT_CONFIG;
  const run = runs.find(x => x.cfg.id === pick);
  if (!run) { console.error(`ไม่มี config ${pick} (มี ${CONFIGS.map(c => c.id).join(', ')})`); process.exit(2); }
  // router scope: does the filtered search even look in the right document?
  const scopeMiss = RQ.map((q, i) => ({ q, i })).filter(({ q, i }) => routed[i].docs && !docsOfQuery(q).every(d => [...routed[i].docs, ...routed[i].shared].includes(d)));
  const noPlan = RQ.filter((_, i) => !routed[i].docs).length;
  const misses = RQ.map((q, i) => ({ q, i, m: run.per[i] })).filter(x => !x.m.filtered.rank || x.m.filtered.rank > 5);

  const groupBy = (key, mode) => { const g = [...new Set(RQ.map(key))];
    return g.map(v => ({ v, s: score(run.per, mode, q => key(q) === v) })); };
  const byDoc = groupBy(q => docsOfQuery(q).join('+'), 'filtered'), byType = groupBy(q => q.type || '-', 'filtered');

  const H = '| config | R@1 | R@5 | R@10 | MRR@10 | ครบทุก gold@10 |', HS = '|---|---|---|---|---|---|';
  const L = [`# ผลชุดทดสอบ M1: การค้นข้อความ (${today})`, '',
    `ชุดคำถาม ${RQ.length} ข้อ (ingest/eval/retrieval.json) · คำตอบอยู่ในส่วนที่ 2 ขึ้นไปของข้อที่ถูกแบ่ง ${nPart2} ข้อ (${pct(nPart2, RQ.length)})`,
    'นับว่าเจอเมื่อ clause ที่ถูกต้องอย่างน้อยหนึ่งข้ออยู่ใน k อันดับแรก (gold ที่เป็นเลขข้อหลักนับทุกส่วนของข้อนั้น) · MRR@10 = ค่าเฉลี่ยของ 1/อันดับแรกที่เจอ',
    `router จับแผนผิดเอกสาร ${scopeMiss.length} ข้อ · ไม่จับแผนเลย (ค้นทุกเอกสาร) ${noPlan} ข้อ`, ''];
  MODES.forEach(([mode, name]) => {
    L.push(`## ${mode}: ${name}`, '', H, HS, ...summary.map(s => `| ${s.id} ${s.label} | ${metricCells(s[mode]).join(' | ')} |`), '');
  });
  L.push(`## แยกตามตำแหน่งคำตอบ (filtered)`, '', '| config | ส่วนที่ 2+ (' + nPart2 + ' ข้อ) R@1 | R@5 | R@10 | MRR | ส่วนแรก/ไม่แบ่ง (' + (RQ.length - nPart2) + ' ข้อ) R@1 | R@5 | R@10 | MRR |',
    '|---|---|---|---|---|---|---|---|---|',
    ...summary.map(s => `| ${s.id} | ${[s.part2, s.part1].flatMap(x => [...KS.map(k => pct(x['r' + k] * x.n, x.n)), f2(x.mrr)]).join(' | ')} |`), '');
  L.push(`## ${pick} แยกตามเอกสารและชนิดคำถาม (filtered)`, '', '| กลุ่ม | ข้อ | R@1 | R@5 | R@10 | MRR@10 |', '|---|---|---|---|---|---|',
    ...byDoc.map(({ v, s }) => `| ${v} | ${s.n} | ${KS.map(k => pct(s['r' + k] * s.n, s.n)).join(' | ')} | ${f2(s.mrr)} |`),
    ...byType.map(({ v, s }) => `| ${v} | ${s.n} | ${KS.map(k => pct(s['r' + k] * s.n, s.n)).join(' | ')} | ${f2(s.mrr)} |`), '');
  L.push(`## ข้อที่ไม่เจอใน 5 อันดับแรก: ${pick} filtered (${misses.length} ข้อ)`, '',
    'อันดับ = อันดับของ gold แรกใน 10 อันดับ (- = ไม่อยู่ใน 10) · ข้อที่ได้ = 3 อันดับแรกที่ค้นได้', '',
    '| id | คำถาม | router จับแผน | gold | อันดับ filtered/global/oracle | 3 อันดับแรกที่ได้ |', '|---|---|---|---|---|---|',
    ...misses.map(({ q, i, m }) => `| ${q.id} | ${cell(q.q)} | ${routed[i].r.plans.join(', ') || '-'} | ${q.gold.join(', ')} | ${MODES.map(([md]) => m[md].rank || '-').join('/')} | ${m.filtered.hits.slice(0, 3).map(k => `${k} (${refOf(k)})`).join('; ')} |`), '');
  if (scopeMiss.length) L.push('## router จับแผนแล้วค้นผิดเอกสาร', '', '| id | คำถาม | แผนที่ถูก | router จับ |', '|---|---|---|---|',
    ...scopeMiss.map(({ q, i }) => `| ${q.id} | ${cell(q.q)} | ${q.plan} | ${routed[i].r.plans.join(', ')} |`), '');
  write('eval_retrieval.md', L);

  if (asJson) {
    const r3 = s => ({ n: s.n, r1: +s.r1.toFixed(3), r5: +s.r5.toFixed(3), r10: +s.r10.toFixed(3), mrr: +s.mrr.toFixed(3), all10: +s.all10.toFixed(3) });
    console.log(JSON.stringify({ date: today, queries: RQ.length, part2: nPart2, scopeMiss: scopeMiss.map(x => x.q.id), noPlan,
      configs: summary.map(s => ({ id: s.id, label: s.label, opts: CONFIGS.find(c => c.id === s.id).opts || 'default',
        ...Object.fromEntries(MODES.map(([md]) => [md, r3(s[md])])), part2: r3(s.part2), part1: r3(s.part1) })),
      missesOf: pick, misses: misses.map(({ q, i, m }) => ({ id: q.id, gold: q.gold, plans: routed[i].r.plans,
        rank: Object.fromEntries(MODES.map(([md]) => [md, m[md].rank || null])), top3: m.filtered.hits.slice(0, 3) })) }, null, 1));
    return;
  }
  out(`M1 ${RQ.length} ข้อ (ส่วนที่ 2+: ${nPart2}) · router ผิดเอกสาร ${scopeMiss.length} · ไม่จับแผน ${noPlan}`);
  out('config'.padEnd(6) + MODES.map(([md]) => ('  ' + md + ' R@1/R@5/R@10/MRR').padEnd(34)).join('') + '  part2 R@5');
  summary.forEach(s => out(s.id.padEnd(6) + MODES.map(([md]) => ('  ' + [...KS.map(k => pct(s[md]['r' + k] * s[md].n, s[md].n)), f2(s[md].mrr)].join(' / ')).padEnd(34)).join('') + '  ' + pct(s.part2.r5 * s.part2.n, s.part2.n)));
  // gold in a plan's own document (ranked against it) vs in a corpus-only one, whose hits come after the plan's top 5:
  // for those, "returned" = among the hits searchChunks gives the model (top 5 + up to sharedMax)
  const shared = q => docsOfQuery(q).some(d => SHARED.includes(d)), sm = mkSearch(D).opts.sharedMax;
  const own = score(run.per, 'filtered', q => !shared(q)), shIx = RQ.map((q, i) => i).filter(i => shared(RQ[i]));
  const shGot = shIx.filter(i => run.per[i].filtered.rank && run.per[i].filtered.rank <= 5 + sm).length;
  out(`\n${pick} filtered แยกตามที่อยู่ของ gold: เอกสารของแผน ${own.n} ข้อ R@1 ${pct(own.r1 * own.n, own.n)} R@5 ${pct(own.r5 * own.n, own.n)} MRR ${f2(own.mrr)}` +
    ` · เอกสารประกอบ ${shIx.length} ข้อ อยู่ในผลค้นที่ส่ง (5+${sm}) ${shGot}/${shIx.length}`);
  out(`\nไม่เจอใน 5 อันดับแรก (${pick}, filtered): ${misses.length}`);
  misses.forEach(({ q, i, m }) => out(`  ${q.id.padEnd(7)} ${q.q}\n          gold ${q.gold.join(', ')} · อันดับ ${MODES.map(([md]) => m[md].rank || '-').join('/')} · plans [${routed[i].r.plans}] · ได้ ${m.filtered.hits.slice(0, 3).join(', ')}`));
  out('\nเขียน ingest/out/eval_retrieval.md');
}

// ---------- M2 ----------
function paraphrase() {
  const S = mkSearch(D);
  const CX = mkContext ? mkContext(D, { router: R, search: S, rules: mkRules ? mkRules(D) : null }) : null;
  const nodeName = new Map([...(D.events || []).map(n => [n.name, n.id]), ...(D.factors || []).map(n => [n.name, n.id])]);
  const hasNodeSearch = typeof S.nodeSearch === 'function';
  const rows = PQ.map(p => {
    const r = R.route(p.q);
    const got = Object.fromEntries(LABELS.map(t => [t, ids(r[t])]));
    const res = {};
    Object.entries(p.expect).forEach(([t, want]) => { const miss = want.filter(id => !got[t].includes(id)); res[t] = { want, miss, ok: !miss.length }; });
    const extraPlans = p.expect.plans ? got.plans.filter(id => !p.expect.plans.includes(id)) : [];
    const noEF = !got.events.length && !got.factors.length && !r.offtopic;
    // B1 (a): top-1 nodeSearch over events/factors, no threshold
    const top1 = hasNodeSearch && noEF ? (S.nodeSearch(p.q, { kinds: ['event', 'factor'], top: 1 })[0] || null) : null;
    // B1 (b): what build(text, null, {suggest:true}) adds (context.js gates it with NODE_MIN / NODE_MARGIN)
    let gated = null;
    if (CX && noEF) {
      try { const b = CX.build(p.q, null, { suggest: true });
        const s = ((b.ctx.scenario) || []).filter(x => x.matched_by === 'text_similarity');
        gated = s.length ? { kind: s[0].kind === 'เหตุการณ์' ? 'event' : 'factor', id: nodeName.get(s[0].name) || s[0].name } : null;
      } catch (e) { gated = { error: String(e.message || e) }; }
    }
    return { p, r, got, res, extraPlans, noEF, top1, gated };
  });

  const typeStats = LABELS.map(t => {
    const g = rows.filter(x => x.res[t]);
    const want = g.reduce((a, x) => a + x.res[t].want.length, 0), miss = g.reduce((a, x) => a + x.res[t].miss.length, 0);
    return { t, n: g.length, ok: g.filter(x => x.res[t].ok).length, ids: want, hit: want - miss };
  }).filter(s => s.n);
  const okAll = rows.filter(x => Object.values(x.res).every(v => v.ok)).length;
  const extra = rows.filter(x => x.extraPlans.length);

  // events + factors together, under the router alone and with each B1 variant added
  const EF = x => [...(x.p.expect.events || []), ...(x.p.expect.factors || [])];
  const OK = x => [...EF(x), ...((x.p.also || {}).events || []), ...((x.p.also || {}).factors || [])];
  const efRows = rows.filter(x => EF(x).length);
  const efRecall = add => { let want = 0, hit = 0, items = 0;
    efRows.forEach(x => { const have = new Set([...x.got.events, ...x.got.factors]); const a = add(x); if (a && a.id) have.add(a.id);
      const w = EF(x); want += w.length; const h = w.filter(id => have.has(id)).length; hit += h; if (h === w.length) items++; });
    return { want, hit, items, n: efRows.length }; };
  // an added node is right when it is expected or listed in `also`; wrong otherwise, split by whether the item expects
  // any event/factor at all (spurious = a scenario node on a question that has none, e.g. an NCB question)
  const judge = add => { const r = { right: 0, wrong: 0, spurious: 0, list: [] };
    rows.forEach(x => { const a = add(x); if (!a || !a.id) return;
      const v = OK(x).includes(a.id) ? 'right' : EF(x).length ? 'wrong' : 'spurious';
      r[v]++; r.list.push({ id: x.p.id, q: x.p.q, add: a.id, kind: a.kind, verdict: v, score: a.score }); });
    return r; };
  // the router's own event/factor links that are neither expected nor in `also`
  const routerExtra = rows.flatMap(x => [...x.got.events, ...x.got.factors].filter(id => !OK(x).includes(id)).map(id => ({ id: x.p.id, node: id })));
  const base = efRecall(() => null);
  const variants = [];
  if (hasNodeSearch) variants.push({ id: 'top1', label: 'router ∪ nodeSearch อันดับ 1 (ไม่มีเกณฑ์)', rec: efRecall(x => x.top1), j: judge(x => x.top1) });
  if (CX) variants.push({ id: 'suggest', label: 'build({suggest:true}) (เกณฑ์ใน context.js)', rec: efRecall(x => x.gated), j: judge(x => x.gated) });
  const noEFn = rows.filter(x => x.noEF).length;

  const failRows = rows.filter(x => Object.values(x.res).some(v => !v.ok));
  const L = [`# ผลชุดทดสอบ M2: ถามคำถามเดิมด้วยคำอื่น (${today})`, '',
    `${PQ.length} ข้อ จากคำถาม E1 ${new Set(PQ.map(p => p.source)).size} ข้อ (ingest/eval/paraphrase.json) · ผ่านทุกป้าย ${okAll}/${PQ.length} (${pct(okAll, PQ.length)})`,
    'ผ่านป้ายหนึ่งชนิดเมื่อ router จับ id ที่คาดไว้ได้ครบ (จับเกินไม่นับว่าตก แต่แผนที่เกินแสดงแยกไว้)', '',
    '| ชนิดป้าย | ข้อที่ผ่าน | id ที่จับได้ |', '|---|---|---|',
    ...typeStats.map(s => `| ${s.t} | ${s.ok}/${s.n} (${pct(s.ok, s.n)}) | ${s.hit}/${s.ids} (${pct(s.hit, s.ids)}) |`), '',
    `จับแผนเกินที่คาด ${extra.length} ข้อ${extra.length ? ': ' + extra.map(x => `${x.p.id} (+${x.extraPlans.join(',')})`).join(', ') : ''}`,
    `router จับเหตุการณ์/ปัจจัยที่ไม่อยู่ใน expect หรือ also ${routerExtra.length} ครั้ง${routerExtra.length ? ': ' + routerExtra.map(x => `${x.id} (${x.node})`).join(', ') : ''}`, '',
    '## B1: เติมเหตุการณ์/ปัจจัยด้วยความคล้ายของข้อความ', '',
    `ใช้เฉพาะข้อที่ router ไม่จับเหตุการณ์/ปัจจัยเลย (${noEFn} ข้อ) · คิด recall บน ${base.n} ข้อที่คาดเหตุการณ์/ปัจจัยไว้`,
    'เติมถูก = อยู่ใน expect หรือ also · เติมผิด = ข้อนั้นคาดเหตุการณ์/ปัจจัยอื่น · เติมเกิน = ข้อนั้นไม่ควรมีเหตุการณ์/ปัจจัย (เช่น ถามเรื่องส่วนลด)', '',
    '| วิธี | ข้อที่ครบ | id ที่จับได้ | เติมถูก | เติมผิด | เติมเกิน |', '|---|---|---|---|---|---|',
    `| router อย่างเดียว | ${base.items}/${base.n} (${pct(base.items, base.n)}) | ${base.hit}/${base.want} (${pct(base.hit, base.want)}) | - | - | - |`,
    ...variants.map(v => `| ${v.label} | ${v.rec.items}/${v.rec.n} (${pct(v.rec.items, v.rec.n)}) | ${v.rec.hit}/${v.rec.want} (${pct(v.rec.hit, v.rec.want)}) | ${v.j.right} | ${v.j.wrong} | ${v.j.spurious} |`), ''];
  if (!hasNodeSearch) L.push('search.js ยังไม่มี nodeSearch จึงไม่ได้วัด B1', '');
  variants.forEach(v => { if (v.j.list.length) L.push(`### สิ่งที่ ${v.id} เติม`, '', '| id | คำถาม | เติม | ผล |', '|---|---|---|---|',
    ...v.j.list.map(a => `| ${a.id} | ${cell(a.q)} | ${a.kind}:${a.add}${a.score ? ' (' + f2(a.score) + ')' : ''} | ${{ right: 'ถูก', wrong: 'ผิด', spurious: 'เกิน' }[a.verdict]} |`), ''); });
  L.push(`## ข้อที่ไม่ผ่าน (${failRows.length})`, '', '| id | ต้นทาง | คำถาม | ขาด | router จับได้ |', '|---|---|---|---|---|',
    ...failRows.map(x => `| ${x.p.id} | ${x.p.source} | ${cell(x.p.q)} | ${Object.entries(x.res).filter(([, v]) => !v.ok).map(([t, v]) => t + ': ' + v.miss.join(',')).join('; ')} | ${LABELS.filter(t => x.got[t].length).map(t => t + ' ' + x.got[t].join(',')).join('; ') || '-'} |`), '');
  write('eval_paraphrase.md', L);

  if (asJson) {
    console.log(JSON.stringify({ date: today, items: PQ.length, sources: new Set(PQ.map(p => p.source)).size, passAll: okAll,
      labels: Object.fromEntries(typeStats.map(s => [s.t, { items: s.n, pass: s.ok, ids: s.ids, hit: s.hit }])),
      extraPlans: extra.map(x => ({ id: x.p.id, extra: x.extraPlans })), routerExtraNodes: routerExtra,
      b1: { noEventFactor: noEFn, router: base, variants: variants.map(v => ({ id: v.id, ...v.rec, right: v.j.right, wrong: v.j.wrong, spurious: v.j.spurious, added: v.j.list })) },
      failures: failRows.map(x => ({ id: x.p.id, source: x.p.source, miss: Object.fromEntries(Object.entries(x.res).filter(([, v]) => !v.ok).map(([t, v]) => [t, v.miss])) })) }, null, 1));
    return;
  }
  out(`M2 ${PQ.length} ข้อ · ผ่านทุกป้าย ${okAll}/${PQ.length}`);
  typeStats.forEach(s => out(`  ${s.t.padEnd(12)} ข้อ ${s.ok}/${s.n} (${pct(s.ok, s.n)})  id ${s.hit}/${s.ids}`));
  out(`  แผนเกิน ${extra.length} ข้อ · เหตุการณ์/ปัจจัยที่ router จับเกิน ${routerExtra.length}`);
  out(`B1 (ข้อที่ router ไม่จับเหตุการณ์/ปัจจัย ${noEFn}): router ${base.hit}/${base.want}` + variants.map(v => ` · ${v.id} ${v.rec.hit}/${v.rec.want} (ถูก ${v.j.right} ผิด ${v.j.wrong} เกิน ${v.j.spurious})`).join(''));
  out(`\nไม่ผ่าน ${failRows.length}:`);
  failRows.forEach(x => out(`  ${x.p.id.padEnd(11)} ${x.p.q}\n              ขาด ${Object.entries(x.res).filter(([, v]) => !v.ok).map(([t, v]) => t + ':' + v.miss.join(',')).join('; ')}`));
  out('\nเขียน ingest/out/eval_paraphrase.md');
}

// ---------- D1 on M1 ----------
// citable = a gold clause id is in build().allowed · with text = a gold clause is in the context with its text (an id
// alone lets the model cite it but not read it) · BM25 rank and the graph both feed build(), so this is the end-to-end
// figure for what the model sees
function context() {
  const CX = mkContext(D, { router: R, search: mkSearch(D), rules: mkRules ? mkRules(D) : null });
  const withText = o => { const got = new Set(); JSON.stringify(o, (k, v) => { if (v && typeof v === 'object' && v.clause_id && v.text) got.add(v.clause_id); return v; }); return got; };
  const hit = (ks, q) => [...ks].some(k => q.gold.some(id => same(k, id)));
  const VARIANTS = [['pruned', 'ค่าที่ใช้จริง (D1 ตัดกราฟย่อย)', {}], ['full', 'ไม่ตัดกราฟย่อย', { prune: false }],
    ['single', 'ไม่ดึงชิ้นถัดไป (Q4)', { siblings: 0 }], ['repeat', 'ไม่ตัดข้อความซ้ำ (Q4)', { once: false }]];
  const rows = RQ.map(q => Object.fromEntries(VARIANTS.map(([id, , opt]) => {
    const b = CX.build(q.q, null, opt);
    return [id, { size: JSON.stringify(b.ctx).length, cite: hit(b.allowed, q), text: hit(withText(b.ctx), q) }];
  })));
  const sum = id => { const xs = rows.map(r => r[id]); const sz = xs.map(x => x.size).sort((a, b) => a - b);
    return { cite: xs.filter(x => x.cite).length, text: xs.filter(x => x.text).length, avg: Math.round(sz.reduce((a, b) => a + b, 0) / sz.length),
      p50: sz[Math.floor(sz.length / 2)], max: sz[sz.length - 1] }; };
  const S = Object.fromEntries(VARIANTS.map(([id]) => [id, sum(id)]));
  const lost = RQ.filter((q, i) => rows[i].full.text && !rows[i].pruned.text);
  const gained = RQ.filter((q, i) => !rows[i].full.text && rows[i].pruned.text);
  const L = [`# ผลชุดทดสอบ M1 แบบครบทาง: context ที่ส่งให้โมเดล (${today})`, '',
    `${RQ.length} คำถาม (ingest/eval/retrieval.json) · ผ่าน build() ของหน้าเว็บทั้งเส้น (router, กราฟ, BM25, rules)`,
    'อ้างได้ = gold clause อยู่ใน allowlist ของ citation · ส่งพร้อมข้อความ = ข้อความของ gold clause อยู่ใน context', '',
    '| วิธี | อ้างได้ | ส่งพร้อมข้อความ | context เฉลี่ย | มัธยฐาน | สูงสุด |', '|---|---|---|---|---|---|',
    ...VARIANTS.map(([id, label]) => { const x = S[id]; return `| ${label} | ${x.cite}/${RQ.length} (${pct(x.cite, RQ.length)}) | ${x.text}/${RQ.length} (${pct(x.text, RQ.length)}) | ${x.avg.toLocaleString('en')} | ${x.p50.toLocaleString('en')} | ${x.max.toLocaleString('en')} |`; }), '',
    `ตัดแล้วเสียข้อความของ gold ${lost.length} ข้อ${lost.length ? ': ' + lost.map(q => q.id).join(', ') : ''} · ตัดแล้วได้เพิ่ม ${gained.length} ข้อ${gained.length ? ': ' + gained.map(q => q.id).join(', ') : ''}`, ''];
  // by where the gold sits: a plan's own document, or a corpus-only one (endorsements, laws), which search adds after the plan's top 5
  const where = q => docsOfQuery(q).some(d => SHARED.includes(d)) ? 'เอกสารประกอบ (แนบท้าย/กฎหมาย)' : 'เอกสารของแผน';
  const groups = [...new Set(RQ.map(where))];
  L.push('| gold อยู่ใน | ข้อ | ส่งพร้อมข้อความ (ค่าที่ใช้จริง) |', '|---|---|---|',
    ...groups.map(g => { const ix = RQ.map((q, i) => i).filter(i => where(RQ[i]) === g); const n = ix.filter(i => rows[i].pruned.text).length;
      return `| ${g} | ${ix.length} | ${n}/${ix.length} (${pct(n, ix.length)}) |`; }), '',
    `ไม่ได้ส่งข้อความของ gold (ค่าที่ใช้จริง): ${RQ.filter((q, i) => !rows[i].pruned.text).map(q => q.id).join(', ') || '-'}`, '');
  write('eval_context.md', L);
  if (asJson) return console.log(JSON.stringify({ date: today, queries: RQ.length, ...S, lost: lost.map(q => q.id), gained: gained.map(q => q.id) }, null, 1));
  VARIANTS.forEach(([id, label]) => { const x = S[id]; out(`${label.padEnd(28)} อ้างได้ ${x.cite}/${RQ.length} · ส่งพร้อมข้อความ ${x.text}/${RQ.length} · context เฉลี่ย ${x.avg} มัธยฐาน ${x.p50} สูงสุด ${x.max}`); });
  out(`ตัดแล้วเสีย ${lost.length}: ${lost.map(q => q.id).join(' ')} · ได้เพิ่ม ${gained.length}: ${gained.map(q => q.id).join(' ')}`);
  L.slice(-6).forEach(l => out(l));
  out('\nเขียน ingest/out/eval_context.md');
}
