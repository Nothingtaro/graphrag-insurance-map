// A2: dense retrieval + RRF, as an ABLATION ONLY. Nothing here is wired into the page.
// Compares, on every eval file that has gold clauses, production BM25 (public/js/search.js), BM25 without the A1
// headers, dense retrieval with multilingual embedding models run in Node via ONNX (transformers.js), and
// hybrid = search.rrf([BM25 top-50, dense top-50], k) for k in 10/30/60. Each config is scored "filtered"
// (restricted to the documents of the router's plans, as production does) and "global" (whole corpus).
//
// Setup, outside the repo, so the project's package.json and node_modules stay untouched:
//   npm install --prefix <DIR> @huggingface/transformers
// Run:
//   DENSE_DEPS=<DIR> node eval/dense_ablation.mjs [--models e5s,e5s32,bgem3] [--variants head,plain] [--json]
// env:
//   DENSE_DEPS   (required) the folder given to npm --prefix; transformers.js is imported from its node_modules
//   DENSE_CACHE  (optional) model download cache, default <DENSE_DEPS>/models. The first run downloads the models
//                from huggingface.co (e5s 118 MB, e5s32 470 MB, bgem3 570 MB); later runs load from the cache.
// Outputs (out/, gitignored): dense_ablation.md · dense_ablation.json (--json) · passage vectors
// dense_<model>_<variant>.json keyed by clause id + a hash of the embedded text, so a rerun embeds only what changed.
// Variants: head = the A1 contextual header (heading chain, minus a heading the chunk already starts with, the same
// rule as search.js) + text · plain = text only.
// Metrics, the same as M1 (eval/eval_retrieval.mjs): Recall@k = share of queries with at least one gold clause in the
// top k (a base id matches any of its _pN parts) · MRR@10 = mean 1/rank of the first gold in the top 10 · all@10 =
// every gold clause in the top 10.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import os from 'node:os';

const DEPS = process.env.DENSE_DEPS;
if (!DEPS) { console.error('DENSE_DEPS is not set: npm install --prefix <DIR> @huggingface/transformers, then DENSE_DEPS=<DIR> node eval/dense_ablation.mjs'); process.exit(2); }
const CACHE = process.env.DENSE_CACHE || join(DEPS, 'models');
const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1].split(',') : def; };

const MODELS = {
  e5s: { id: 'Xenova/multilingual-e5-small', dtype: 'q8', file: 'model_quantized', pooling: 'mean', q: 'query: ', p: 'passage: ' },
  e5s32: { id: 'Xenova/multilingual-e5-small', dtype: 'fp32', file: 'model', pooling: 'mean', q: 'query: ', p: 'passage: ' },
  bgem3: { id: 'Xenova/bge-m3', dtype: 'q8', file: 'model_quantized', pooling: 'cls', q: '', p: '' },
};
const useModels = arg('--models', ['e5s', 'e5s32', 'bgem3']);
const useVariants = arg('--variants', ['head', 'plain']);
const bad = useModels.filter(m => !MODELS[m]);
if (bad.length) { console.error(`unknown model ${bad} (have ${Object.keys(MODELS)})`); process.exit(2); }
const KS = [10, 30, 60], TOP = 50;

// ---- the page's own data, router and search
const js = new URL('../public/js/', import.meta.url);
const D = new Function(readFileSync(new URL('data.js', js), 'utf8') + ';return DATA')();
const R = new Function(readFileSync(new URL('route.js', js), 'utf8') + ';return makeRouter')()(D);
const makeSearch = new Function(readFileSync(new URL('search.js', js), 'utf8') + ';return makeSearch')();
const S = makeSearch(D), S0 = makeSearch(D, { headers: false }), SB = makeSearch(D, { headers: true, expand: 'graph' });
const KEYS = Object.keys(D.clauses);
const same = (hit, id) => hit === id || hit.startsWith(id + '_p');

// ---- eval sets: questions.json (`clauses`) and retrieval.json (`gold`); paraphrase.json too if it carries clause gold
const EVAL = new URL('cases/', import.meta.url);
const SETS = [['questions.json', 'questions', 'clauses'], ['retrieval.json', 'queries', 'gold'], ['paraphrase.json', 'queries', 'gold']]
  .filter(([f]) => existsSync(new URL(f, EVAL)))
  .map(([f, list, gold]) => {
    const j = JSON.parse(readFileSync(new URL(f, EVAL), 'utf8'));
    const items = (j[list] || []).filter(x => Array.isArray(x[gold]) && x[gold].length).map(x => ({ id: x.id, q: x.q, gold: x[gold] }));
    return { file: f, items };
  }).filter(s => s.items.length);
const unknown = SETS.flatMap(s => s.items.flatMap(x => x.gold.filter(g => !KEYS.some(k => same(k, g))).map(g => `${s.file} ${x.id}: no clause ${g}`)));
if (unknown.length) console.error('skipped gold ids not in data.js:\n  ' + unknown.join('\n  '));
SETS.forEach(s => s.items.forEach(x => { x.gold = x.gold.filter(g => KEYS.some(k => same(k, g)));
  const r = R.route(x.q); x.docs = r.plans.length ? [...new Set(r.plans.map(id => D.plans.find(p => p.id === id).doc))] : null; }));
SETS.forEach(s => { s.items = s.items.filter(x => x.gold.length); });
console.error(`eval sets: ${SETS.map(s => `${s.file} (${s.items.length})`).join(', ') || 'none'}`);
if (!SETS.length) { console.error('no eval file with gold clauses'); process.exit(2); }
const ALLQ = SETS.flatMap(s => s.items);

// ---- passages
const headText = c => (c.head || []).filter(h => !c.text.startsWith(h)).join(' ');
const passage = (k, variant) => { const c = D.clauses[k]; return variant === 'head' ? (headText(c) + ' ' + c.text).trim() : c.text; };
const hash = s => createHash('sha1').update(s).digest('hex').slice(0, 16);
const b64 = v => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64');
const unb64 = s => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };

const OUT = new URL('../out/eval/', import.meta.url), VEC = new URL('../out/vectors/', import.meta.url);
[OUT, VEC].forEach(d => mkdirSync(d, { recursive: true }));
const T = await import(pathToFileURL(join(DEPS, 'node_modules/@huggingface/transformers/dist/transformers.node.mjs')).href);
T.env.cacheDir = CACHE;

const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const p95 = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] : 0; };
function diskMB(m) {
  const dir = join(CACHE, ...m.id.split('/'));
  if (!existsSync(dir)) return 0;
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
  return walk(dir).filter(f => { const b = f.split(/[\\/]/).pop(); return !/\.onnx(_data)?$/.test(b) || b === m.file + '.onnx' || b === m.file + '.onnx_data'; })
    .reduce((a, f) => a + statSync(f).size, 0) / 1e6;
}

// dense: per model, load once, embed passages (cached) for each variant, embed every query one at a time (as a server would)
const DENSE = {}; // `${model}/${variant}` -> Map(query text -> ranked ids over all docs, with scores)
const LAT = {};
for (const name of useModels) {
  const m = MODELS[name];
  const cached = existsSync(join(CACHE, ...m.id.split('/'), 'onnx', m.file + '.onnx'));
  let t0 = performance.now();
  const ex = await T.pipeline('feature-extraction', m.id, { dtype: m.dtype, device: 'cpu' });
  const lat = LAT[name] = { model: m.id, dtype: m.dtype, pooling: m.pooling, load_ms: Math.round(performance.now() - t0), downloaded: !cached, disk_mb: Math.round(diskMB(m)) };
  const embed = async texts => { const o = await ex(texts, { pooling: m.pooling, normalize: true }); const dim = o.dims[o.dims.length - 1];
    return texts.map((_, i) => o.data.slice(i * dim, (i + 1) * dim)); };
  console.error(`${name}: ${m.id} ${m.dtype} loaded in ${lat.load_ms} ms${cached ? '' : ' (incl. download)'} · ${lat.disk_mb} MB on disk`);

  // queries: one at a time, after a warm-up, timed
  await embed([m.q + 'ทดสอบ']);
  const qv = new Map(), qms = [];
  for (const x of ALLQ) { if (qv.has(x.q)) continue; t0 = performance.now(); qv.set(x.q, (await embed([m.q + x.q]))[0]); qms.push(performance.now() - t0); }
  lat.query_ms_median = +median(qms).toFixed(1); lat.query_ms_p95 = +p95(qms).toFixed(1); lat.queries = qms.length;

  for (const variant of useVariants) {
    const f = new URL(`dense_${name}_${variant}.json`, VEC);
    const store = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
    const old = store && store.model === m.id && store.dtype === m.dtype ? store.vec : {};
    if (store && store.ms_per_chunk) lat[`passage_ms_per_chunk_${variant}`] = store.ms_per_chunk;
    const vec = {}, todo = [];
    KEYS.forEach(k => { const t = m.p + passage(k, variant), h = hash(t); if (old[k] && old[k][0] === h) vec[k] = old[k]; else todo.push({ k, t, h }); });
    if (todo.length) {
      todo.sort((a, b) => a.t.length - b.t.length); // similar lengths per batch, less padding
      t0 = performance.now();
      for (let i = 0; i < todo.length; i += 8) {
        const batch = todo.slice(i, i + 8), vs = await embed(batch.map(x => x.t));
        batch.forEach((x, j) => { vec[x.k] = [x.h, b64(vs[j])]; });
        if ((i / 8) % 20 === 0) process.stderr.write(`\r  ${name}/${variant}: ${Math.min(i + 8, todo.length)}/${todo.length}`);
      }
      const ms = performance.now() - t0;
      lat[`passage_ms_per_chunk_${variant}`] = +(ms / todo.length).toFixed(1);
      process.stderr.write(`\r  ${name}/${variant}: embedded ${todo.length} chunks in ${(ms / 1000).toFixed(1)} s\n`);
      writeFileSync(f, JSON.stringify({ model: m.id, dtype: m.dtype, pooling: m.pooling, variant, dim: unb64(vec[KEYS[0]][1]).length,
        ms_per_chunk: todo.length >= 100 ? lat[`passage_ms_per_chunk_${variant}`] : (store && store.ms_per_chunk) || null, vec }));
    } else console.error(`  ${name}/${variant}: all ${KEYS.length} chunk vectors from cache`);
    const P = KEYS.map(k => unb64(vec[k][1]));
    lat.dim = P[0].length; lat.index_mb_f32 = +(P.length * P[0].length * 4 / 1e6).toFixed(1);
    const ranked = new Map();
    qv.forEach((v, q) => {
      const sc = P.map(p => { let s = 0; for (let i = 0; i < p.length; i++) s += p[i] * v[i]; return s; });
      ranked.set(q, KEYS.map((k, i) => [k, sc[i]]).sort((a, b) => b[1] - a[1]).map(([k]) => k));
    });
    DENSE[`${name}/${variant}`] = ranked;
  }
  if (ex.dispose) await ex.dispose();
}

// BM25 latency, for scale
const bms = [];
ALLQ.forEach(x => { const t0 = performance.now(); S.bm25(x.q, { docs: x.docs, top: TOP }); bms.push(performance.now() - t0); });
LAT.bm25 = { query_ms_median: +median(bms).toFixed(2), query_ms_p95: +p95(bms).toFixed(2) };

// ---- configs: each returns a ranked id list for (item, docs|null)
const inDocs = docs => k => !docs || docs.includes(D.clauses[k].doc);
const bm = (SS, x, docs) => SS.bm25(x.q, { docs, top: TOP }).hits.map(h => h.k);
const dense = (key, x, docs) => DENSE[key].get(x.q).filter(inDocs(docs)).slice(0, TOP);
// BM25: the page's defaults, without A1, and A1+B2 (graph query expansion), the baseline the plan's gate names.
// Hybrids fuse dense with the production BM25 ("rrf prod+...") and with A1+B2 ("rrf a1b2+...").
const BMS = [['BM25 (production)', S, 'prod'], ['BM25 headers:false', S0, null], ['BM25 A1+B2', SB, 'a1b2']];
const CONFIGS = BMS.map(([label, SS]) => [label, (x, d) => bm(SS, x, d)]);
Object.keys(DENSE).forEach(key => {
  CONFIGS.push([`dense ${key}`, (x, d) => dense(key, x, d)]);
  BMS.filter(b => b[2]).forEach(([, SS, tag]) => KS.forEach(k =>
    CONFIGS.push([`rrf ${tag}+${key} k=${k}`, (x, d) => S.rrf([bm(SS, x, d), dense(key, x, d)], k).map(h => h.k)])));
});

function score(list, gold) {
  const rank = list.slice(0, 10).findIndex(h => gold.some(g => same(h, g))) + 1, at = n => rank && rank <= n ? 1 : 0;
  return { r1: at(1), r5: at(5), r10: at(10), mrr: rank ? 1 / rank : 0, all10: gold.every(g => list.slice(0, 10).some(h => same(h, g))) ? 1 : 0 };
}
const MODES = { filtered: x => x.docs, global: () => null };
const RES = {};
SETS.forEach(s => {
  RES[s.file] = { n: s.items.length, configs: {} };
  CONFIGS.forEach(([label, fn]) => {
    const out = RES[s.file].configs[label] = {};
    Object.entries(MODES).forEach(([mode, docsOf]) => {
      const per = s.items.map(x => ({ id: x.id, ...score(fn(x, docsOf(x)), x.gold) }));
      const avg = f => per.reduce((a, p) => a + p[f], 0) / per.length;
      out[mode] = { r1: avg('r1'), r5: avg('r5'), r10: avg('r10'), mrr: avg('mrr'), all10: avg('all10'), per };
    });
  });
});

// ---- go/no-go (plan A2): hybrid must beat BM25 by >= +5 points Recall@5 on retrieval.json, filtered. The plan names
// BM25+A1+B2 as the baseline, the page currently runs A1 without B2: the gate uses the stronger of the two, and the
// candidate is the best hybrid at k=60 (the untuned default; the best over all k is reported but picked on the test set)
const GATE = 5;
const ref = RES['retrieval.json'] ? 'retrieval.json' : SETS[0].file;
const C = RES[ref].configs;
const pts = v => +(100 * v).toFixed(1);
// exact two-sided sign test on the queries whose Recall@5 changed (ties dropped)
const signP = (w, l) => { const n = w + l; if (!n) return 1; let t = Math.pow(0.5, n), a = 0; for (let i = 0; i <= Math.min(w, l); i++) { a += t; t = t * (n - i) / (i + 1); } return Math.min(1, 2 * a); };
const baselines = ['BM25 (production)', 'BM25 A1+B2'].map(l => [l, C[l]]);
const strongest = [...baselines].sort((a, b) => b[1].filtered.r5 - a[1].filtered.r5 || b[1].filtered.mrr - a[1].filtered.mrr)[0];
const hybrids = Object.entries(C).filter(([l]) => l.startsWith('rrf'));
const pick = list => [...list].sort((a, b) => b[1].filtered.r5 - a[1].filtered.r5 || b[1].filtered.mrr - a[1].filtered.mrr)[0];
const best60 = pick(hybrids.filter(([l]) => l.endsWith('k=60'))), bestAny = pick(hybrids);
const bestDense = pick(Object.entries(C).filter(([l]) => l.startsWith('dense')));
const vs = ([label, r], [bl, b]) => {
  const d = pts(r.filtered.r5 - b.filtered.r5);
  const win = r.filtered.per.filter((p, i) => p.r5 > b.filtered.per[i].r5).length, lose = r.filtered.per.filter((p, i) => p.r5 < b.filtered.per[i].r5).length;
  return { label, against: bl, r5: pts(r.filtered.r5), delta_r5: d, mrr: +r.filtered.mrr.toFixed(3), better: win, worse: lose, sign_p: +signP(win, lose).toPrecision(2), go: d >= GATE };
};
const verdict = { on: ref, filtered: true, gate_points: GATE, against: strongest[0],
  baselines: baselines.map(([l, r]) => ({ label: l, r5: pts(r.filtered.r5), mrr: +r.filtered.mrr.toFixed(3) })),
  k60: best60 ? vs(best60, strongest) : null, k60_vs_prod: best60 ? vs(best60, baselines[0]) : null,
  best: bestAny ? vs(bestAny, strongest) : null, dense: bestDense ? vs(bestDense, strongest) : null };
// the plan also asks for "อย่างมีนัย": a gain that passes +5 but not the sign test (p < 0.05) is reported as marginal
verdict.go = !!(verdict.k60 && verdict.k60.go);
verdict.significant = !!(verdict.k60 && verdict.k60.sign_p < 0.05);
verdict.status = !verdict.go ? 'NO-GO' : verdict.significant ? 'GO' : 'MARGINAL';
const para = RES['paraphrase.json'];
if (para && verdict.k60) { const b = para.configs[strongest[0]].filtered.r5, h = para.configs[verdict.k60.label].filtered.r5; verdict.paraphrase_delta_r5 = pts(h - b); verdict.go = verdict.go && h >= b; }

// ---- report
const f2 = v => (100 * v).toFixed(1), f3 = v => v.toFixed(3);
const cpu = `${os.cpus()[0].model.trim()} × ${os.cpus().length} threads, Node ${process.version}, transformers.js ${T.env.version || '?'}`;
const md = [`# A2 dense retrieval + RRF (ablation) — ${new Date().toISOString().slice(0, 10)}`, '',
  'ไม่ได้ต่อเข้าแอป · สร้างด้วย `DENSE_DEPS=<DIR> node eval/dense_ablation.mjs` · นับแบบเดียวกับ M1 (eval_retrieval.mjs): Recall@k = สัดส่วนคำถามที่มี gold อย่างน้อยหนึ่งข้อใน top k (base id นับทุก _pN) · MRR@10 · all@10 = gold ครบทุกข้อใน top 10',
  'filtered = ค้นเฉพาะเล่มของแผนที่ router จับได้ (แบบที่หน้าเว็บทำ) · global = ทั้ง corpus · `rrf prod+X` = `search.rrf([BM25 ค่าตั้งต้นของหน้าเว็บ top-50, dense X top-50], k)` · `rrf a1b2+X` = เหมือนกันแต่ใช้ BM25 A1+B2 (`expand: graph`) · head = A1 header + text, plain = text', ''];
SETS.forEach(s => {
  md.push(`## ${s.file} (${s.items.length} คำถาม)`, '', '| config | R@1 | R@5 | R@10 | MRR@10 | all@10 | global R@1 | R@5 | R@10 | MRR@10 | all@10 |', '|---|---|---|---|---|---|---|---|---|---|---|');
  Object.entries(RES[s.file].configs).forEach(([l, r]) => md.push(`| ${l} | ${['r1', 'r5', 'r10'].map(f => f2(r.filtered[f])).join(' | ')} | ${f3(r.filtered.mrr)} | ${f2(r.filtered.all10)} | ${['r1', 'r5', 'r10'].map(f => f2(r.global[f])).join(' | ')} | ${f3(r.global.mrr)} | ${f2(r.global.all10)} |`));
  md.push('');
});
md.push('## โมเดลและเวลา (CPU)', '', cpu, '', '| model | dtype | pooling | dim | ขนาดบนดิสก์ (MB) | เวกเตอร์ทั้ง corpus float32 (MB) | โหลด (ms) | embed query median / p95 (ms) | embed passage (ms/chunk) |', '|---|---|---|---|---|---|---|---|---|');
Object.entries(LAT).filter(([k]) => k !== 'bm25').forEach(([, l]) => md.push(`| ${l.model} | ${l.dtype} | ${l.pooling} | ${l.dim} | ${l.disk_mb} | ${l.index_mb_f32} | ${l.load_ms}${l.downloaded ? ' (รวมดาวน์โหลด)' : ''} | ${l.query_ms_median} / ${l.query_ms_p95} | ${useVariants.map(v => l[`passage_ms_per_chunk_${v}`] != null ? `${v} ${l[`passage_ms_per_chunk_${v}`]}` : `${v} -`).join(', ')} |`));
md.push('', `BM25 (production) ต่อคำถาม: median ${LAT.bm25.query_ms_median} ms / p95 ${LAT.bm25.query_ms_p95} ms`, '');
const vline = v => `${v.label}: R@5 ${v.r5} (${v.delta_r5 >= 0 ? '+' : ''}${v.delta_r5} จุด เทียบ ${v.against}) · MRR ${v.mrr} · ดีขึ้น ${v.better} / แย่ลง ${v.worse} คำถาม (sign test p=${v.sign_p})`;
md.push('## เกณฑ์เปิดใช้ (go/no-go)', '', `เกณฑ์ (แผน A2): hybrid ดีกว่า BM25+A1+B2 อย่างน้อย +${GATE} จุด Recall@5 บน ${ref} แบบ filtered${ref !== 'retrieval.json' ? ' (ยังไม่มี retrieval.json จึงใช้ ' + ref + ' แทน)' : ''} · ใช้ BM25 ที่ดีกว่าระหว่างค่าตั้งต้นของหน้าเว็บกับ A1+B2 เป็นฐาน`, '',
  ...verdict.baselines.map(b => `- ${b.label}: R@5 ${b.r5} · MRR ${b.mrr}`),
  verdict.k60 ? `- hybrid ดีสุดที่ k=60 (ค่าตั้งต้น ไม่จูน): ${vline(verdict.k60)}` : '- ไม่มี hybrid',
  verdict.k60_vs_prod ? `- ตัวเดียวกันเทียบค่าตั้งต้นของหน้าเว็บ: ${vline(verdict.k60_vs_prod)}` : '',
  verdict.best ? `- hybrid ดีสุดทุก k (เลือกบนชุดทดสอบเอง จึงมองโลกในแง่ดีเกินจริง): ${vline(verdict.best)}` : '',
  verdict.dense ? `- dense อย่างเดียวที่ดีสุด: ${vline(verdict.dense)}` : '',
  verdict.paraphrase_delta_r5 != null ? `- paraphrase.json: R@5 ต่างจาก BM25 ${verdict.paraphrase_delta_r5} จุด` : '- ชุด paraphrase ที่มี gold clause: ไม่มี (ตรวจเงื่อนไข "ไม่แย่ลงบน paraphrase" ไม่ได้)',
  '', `**ผล: ${{ GO: 'GO — ถึงเกณฑ์ +' + GATE + ' จุดและมีนัยสำคัญ (sign test p < 0.05)', MARGINAL: 'MARGINAL — ถึง +' + GATE + ' จุดแต่ยังไม่มีนัยสำคัญ (sign test p ≥ 0.05)', 'NO-GO': 'NO-GO (⏸️) — ไม่ถึงเกณฑ์' }[verdict.status]}**`, '');
writeFileSync(new URL('dense_ablation.md', OUT), md.join('\n'));
if (args.includes('--json')) {
  const strip = JSON.parse(JSON.stringify(RES)); Object.values(strip).forEach(s => Object.values(s.configs).forEach(c => Object.values(c).forEach(m => { delete m.per; })));
  writeFileSync(new URL('dense_ablation.json', OUT), JSON.stringify({ date: new Date().toISOString(), cpu, models: LAT, results: strip, verdict }, null, 1));
}

// console table
SETS.forEach(s => {
  console.log(`\n${s.file} (${s.items.length})${' '.repeat(Math.max(1, 28 - s.file.length))}  filtered: R@1   R@5  R@10  MRR  all10 | global: R@1   R@5  R@10  MRR  all10`);
  Object.entries(RES[s.file].configs).forEach(([l, r]) => {
    const row = m => ['r1', 'r5', 'r10'].map(f => f2(r[m][f]).padStart(5)).join(' ') + ' ' + f3(r[m].mrr).padStart(5) + ' ' + f2(r[m].all10).padStart(5);
    console.log(`  ${l.padEnd(34)} ${row('filtered')} | ${row('global')}`);
  });
});
console.log('\n' + cpu);
Object.entries(LAT).forEach(([k, l]) => console.log(`  ${k.padEnd(6)} ${JSON.stringify(l)}`));
console.log(`\ngo/no-go on ${ref} (filtered), gate +${GATE} R@5 over ${verdict.against}: ` + verdict.baselines.map(b => `${b.label} R@5 ${b.r5}`).join(' · ') +
  [['best k=60', verdict.k60], ['same vs production', verdict.k60_vs_prod], ['best any k', verdict.best], ['best dense alone', verdict.dense]].filter(([, v]) => v).map(([t, v]) => `\n  ${t}: ${vline(v)}`).join(''));
console.log(`=> ${verdict.status} · out/eval/dense_ablation.md${args.includes('--json') ? ' · out/eval/dense_ablation.json' : ''}`);
