// Step 5: would search by meaning (bge-m3) help the app? An experiment; nothing here is wired into the page. No Claude call.
// Unlike dense_ablation.mjs (which model, ranks alone), this measures what counts: whether the clause that answers reaches
// Claude, through the page's own build(), when hits by meaning are ADDED to the word search instead of replacing it; and
// whether the model names the right event or factor when the router finds none.
//   npm install --prefix <DIR> @huggingface/transformers       (outside the repo)
//   DENSE_DEPS=<DIR> node eval/semantic_search.mjs [--list]
// Model: models/Xenova/bge-m3 (onnx/model_quantized.onnx, 570 MB, MIT, from huggingface.co). Vectors are kept in
// out/vectors/, so the first run takes about a minute and later ones a few seconds.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { D, RT, RL } from './chat_replay.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), DEPS = process.env.DENSE_DEPS, DIM = 1024;
if (!DEPS) { console.error('DENSE_DEPS is not set: npm install --prefix <DIR> @huggingface/transformers'); process.exit(2); }
if (!existsSync(join(root, 'models/Xenova/bge-m3/onnx/model_quantized.onnx'))) { console.error('models/Xenova/bge-m3 is missing'); process.exit(2); }
const load = (f, name) => new Function(readFileSync(join(root, 'public/js', f), 'utf8') + ';return ' + name)();
const S = load('search.js', 'makeSearch')(D), makeContext = load('context.js', 'makeContext');
const read = f => JSON.parse(readFileSync(new URL('cases/' + f, import.meta.url), 'utf8'));

// ---- question sets; `need`: every group must have one of its clauses in the context with its text
const gold = read('answers.json'), byId = new Map(gold.map(x => [x.id, x])), reworded = read('reworded.json').items;
const SETS = {
  retrieval: read('retrieval.json').queries.map(x => ({ id: x.id, q: x.q, need: [x.gold] })),
  questions: read('questions.json').questions.filter(x => (x.clauses || []).length).map(x => ({ id: x.id, q: x.q, need: [x.clauses] })),
  gold: gold.filter(x => x.turns.length === 1 && (x.cite || []).length).map(x => ({ id: x.id, q: x.turns[0].q, need: x.cite })),
  reworded: reworded.filter(x => (byId.get(x.source).cite || []).length).map(x => ({ id: x.id, q: x.q, need: byId.get(x.source).cite }))
};
const ef = r => [...r.events, ...r.factors];
const LINK = {
  paraphrase: read('paraphrase.json').items.map(x => ({ q: x.q, want: ef({ events: [], factors: [], ...x.expect }), ok: ef({ events: [], factors: [], ...(x.also || {}) }) })),
  reworded: reworded.map(x => ({ q: x.q, want: ef(RT.route(byId.get(x.source).turns[0].q)), ok: [] }))
};

// ---- vectors
const heading = c => (c.head || []).filter(h => !c.text.startsWith(h)).join(' ');
const passage = c => (heading(c) + ' ' + c.text).trim();
const parts = q => [...new Set([q, ...q.split(/[\s,]+/).filter(s => s.length >= 8)])];   // the question, and each phrase of it
const NODES = [...D.events, ...D.factors].map(n => ({ id: n.id, texts: [n.name, ...n.syn, n.name + ': ' + (n.desc || '')] }));
const texts = [...new Set([...Object.values(D.clauses).map(passage), ...NODES.flatMap(n => n.texts), ...Object.values(SETS).flat().map(x => x.q), ...Object.values(LINK).flat().flatMap(x => parts(x.q))])];
const dir = join(root, 'out/vectors'), fTxt = join(dir, 'bgem3_texts.json'), fVec = join(dir, 'bgem3_texts.bin'), V = new Map();
mkdirSync(dir, { recursive: true });
if (existsSync(fTxt) && existsSync(fVec)) { const b = readFileSync(fVec), all = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  JSON.parse(readFileSync(fTxt, 'utf8')).forEach((t, i) => V.set(t, all.subarray(i * DIM, (i + 1) * DIM))); }
const todo = texts.filter(t => !V.has(t)).sort((a, b) => a.length - b.length);
if (todo.length) {
  const T = await import(pathToFileURL(join(DEPS, 'node_modules/@huggingface/transformers/dist/transformers.node.mjs')).href);
  T.env.localModelPath = join(root, 'models/'); T.env.allowRemoteModels = false;
  const embed = await T.pipeline('feature-extraction', 'Xenova/bge-m3', { dtype: 'q8' }), t0 = performance.now();
  for (let i = 0; i < todo.length; i += 16) { const batch = todo.slice(i, i + 16), o = await embed(batch, { pooling: 'cls', normalize: true });
    batch.forEach((t, k) => V.set(t, o.data.slice(k * DIM, (k + 1) * DIM))); }
  const all = new Float32Array(texts.length * DIM); texts.forEach((t, i) => all.set(V.get(t), i * DIM));
  writeFileSync(fVec, Buffer.from(all.buffer)); writeFileSync(fTxt, JSON.stringify(texts));
  console.error(`embedded ${todo.length} texts in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < DIM; i++) s += a[i] * b[i]; return s; };

// ---- 1. does the answering clause reach Claude?
const CL = Object.entries(D.clauses).map(([k, c]) => ({ k, v: V.get(passage(c)) })), ranked = new Map();
const byMeaning = q => { if (!ranked.has(q)) ranked.set(q, CL.map(c => ({ k: c.k, score: dot(V.get(q), c.v) })).sort((a, b) => b.score - a.score)); return ranked.get(q); };
let asked = '';
const scope = o => h => !o.docs || o.docs.includes(D.clauses[h.k].doc), shared = o => h => (o.shared || []).includes(D.clauses[h.k].doc);
const extra = (r, list, n) => ({ ...r, hits: [...r.hits, ...list.filter(h => !r.hits.some(x => x.k === h.k)).slice(0, n)] });
const WAYS = {
  'word search (the app)': r => r,
  'word search +2 more': (r, q, o) => extra(r, S.bm25(q, { docs: o.docs, top: 40 }).hits, 2),
  '+1 by meaning': (r, q, o) => extra(r, byMeaning(asked).filter(scope(o)), 1),
  '+2 by meaning': (r, q, o) => extra(r, byMeaning(asked).filter(scope(o)), 2),
  '+3 by meaning': (r, q, o) => extra(r, byMeaning(asked).filter(scope(o)), 3),
  'merged ranks (RRF)': (r, q, o) => { const words = S.bm25(q, { docs: o.docs, top: 50 }).hits.filter(h => !shared(o)(h)), hit = new Map(words.map(h => [h.k, h]));
    const top = S.rrf([words.map(h => h.k), byMeaning(asked).filter(h => scope(o)(h) && !shared(o)(h)).slice(0, 50).map(h => h.k)]).slice(0, 5).map(x => hit.get(x.k) || { k: x.k, score: 0 });
    return { ...r, hits: [...top, ...r.hits.filter(h => shared(o)(h) && !top.some(x => x.k === h.k))] }; }
};
const same = (k, id) => k === id || k.startsWith(id + '_p');
function textsIn(o, out = new Set()) {
  if (Array.isArray(o)) o.forEach(x => textsIn(x, out));
  else if (o && typeof o === 'object') { if (o.clause_id && o.text) out.add(o.clause_id); Object.values(o).forEach(x => textsIn(x, out)); }
  return out;
}
console.log('1. The answering clause is in what Claude gets, with its text (average characters sent)');
const missed = {};
for (const [name, way] of Object.entries(WAYS)) {
  const CX = makeContext(D, { router: RT, rules: RL, search: { ...S, bm25: (q, o) => way(S.bm25(q, o), q, o) } });
  const cells = Object.entries(SETS).map(([set, items]) => {
    let size = 0; const miss = items.filter(x => { asked = x.q; const { ctx } = CX.build(x.q), sent = [...textsIn(ctx)]; size += JSON.stringify(ctx).length; return !x.need.every(g => g.some(id => sent.some(k => same(k, id)))); }).map(x => x.id);
    missed[name + set] = miss; return `${set} ${items.length - miss.length}/${items.length} (${Math.round(size / items.length)})`.padEnd(29); });
  console.log('  ' + name.padEnd(24) + cells.join(''));
}
if (process.argv.includes('--list')) Object.keys(WAYS).slice(1).forEach(name => Object.keys(SETS).forEach(set => { const a = missed['word search (the app)' + set], b = missed[name + set];
  const won = a.filter(x => !b.includes(x)), lost = b.filter(x => !a.includes(x)); if (won.length || lost.length) console.log(`    ${name} · ${set}: gained ${won.join(' ') || '-'} · lost ${lost.join(' ') || '-'}`); }));

// ---- 2. the right event or factor, on questions where the router finds none
console.log('\n2. Naming the event or factor when the router finds none');
const near = q => NODES.map(n => ({ id: n.id, score: Math.max(...parts(q).flatMap(p => n.texts.map(t => dot(V.get(p), V.get(t))))) })).sort((a, b) => b.score - a.score);
const words = q => S.nodeSearch(q, { kinds: ['event', 'factor'], top: 5 });
Object.entries(LINK).forEach(([set, items]) => {
  const open = items.filter(x => !ef(RT.route(x.q)).length), due = open.filter(x => x.want.length);
  [['words (nodeSearch)', words, [6, 9, 12]], ['meaning (bge-m3)', near, [.65, .7, .75, .8]]].forEach(([name, find, limits]) => {
    const got = open.map(x => ({ x, top: find(x.q)[0] })), right = g => !!g.top && [...g.x.want, ...g.x.ok].includes(g.top.id);
    console.log(`  ${set.padEnd(11)}${name.padEnd(20)}first guess right ${got.filter(g => g.x.want.length && right(g)).length}/${due.length}`.padEnd(62)
      + 'if used from a score of ' + limits.map(l => { const on = got.filter(g => g.top && g.top.score >= l); return `${l}: ${on.filter(right).length} right ${on.filter(g => !right(g)).length} wrong`; }).join(' · '));
  });
});
