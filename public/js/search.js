// Text search over the policy wordings and over graph nodes (no DOM). Shared by public/js/app.js and the
// ingest/*.mjs checks, which load it with new Function(src + ';return makeSearch')() so the evals always run
// the page's own search. Options:
//   headers  A1: index each chunk with its clause heading chain (D.clauses[k].head), so part 3 of a long clause
//            is still found by the words of its title. 'section' also indexes the section title.
//   expand   B2: 'qx' = the hand-written colloquial -> policy-wording table below; 'graph' = that table plus the
//            names of graph nodes whose synonyms appear in the query; 'none' = the query as typed.
//   sharedMax, sharedFloor  for the documents a bm25() call lists in o.shared (corpus-only documents such as laws and
//            endorsements, searched alongside a plan's own; see context.js): their hits come after the plan's top
//            `top`, at most sharedMax of them, and only those scoring at least sharedFloor x the best plan hit. Short law
//            sections share many words with any question, so ranked together they pushed the plan's clauses out.
function makeSearch(D, opts) {
  opts = Object.assign({ headers: 'section', expand: 'graph', sharedMax: 3, sharedFloor: 0.5 }, opts || {});
  const SEG = (typeof Intl !== 'undefined' && Intl.Segmenter) ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
  const STOP = new Set(['และ', 'หรือ', 'ที่', 'ของ', 'ใน', 'การ', 'ให้', 'ได้', 'เป็น', 'จะ', 'ซึ่ง', 'นี้', 'กับ', 'โดย', 'แต่', 'ตาม', 'ไว้', 'ว่า', 'ก็', 'มี', 'ความ', 'ข้อ', 'แห่ง', 'ต่อ', 'จาก', 'เพื่อ', 'อัน', 'หาก', 'ทั้ง', 'ดังกล่าว', 'นั้น', 'ไป', 'มา', 'แก่', 'อยู่', 'เมื่อ', 'ถ้า', 'ไหม', 'อะไร', 'ยังไง', 'อย่างไร', 'บ้าง', 'คะ', 'ครับ', 'ค่ะ', 'จ่าย', 'คุ้มครอง', 'ประเภท', 'บริษัท', 'ประกันภัย', 'กรมธรรม์']);
  // extra stopwords (ablation): words common enough in questions that they mostly match the wrong clause
  (opts.stop || []).forEach(w => STOP.add(w));
  const QX = [['ชั้น', 'ประเภท'], ['รถหาย', 'รถยนต์สูญหาย'], ['ขโมย', 'ลักทรัพย์'], ['เมา', 'เมาสุรา แอลกอฮอล์'], ['ชนเอง', 'ชน คู่กรณี'], ['ไม่มีคู่กรณี', 'คู่กรณี'], ['ไฟไหม้', 'ไฟไหม้'], ['ใบขับขี่', 'ใบอนุญาตขับขี่'],
    ['แบต', 'แบตเตอรี่'], ['ที่ชาร์จ', 'เครื่องชาร์จ'], ['ตู้ชาร์จ', 'เครื่องชาร์จ'], ['wallbox', 'เครื่องชาร์จ'], ['สายชาร์จ', 'สายชาร์จ เครื่องชาร์จ'], ['ชาร์จ', 'ชาร์จ เครื่องชาร์จ']];
  function toks(str) {
    const s0 = String(str || '').toLowerCase().replace(/([฀-๿])\s+(?=[฀-๿])/g, '$1');
    const out = [];
    if (SEG) { for (const g of SEG.segment(s0)) { if (!g.isWordLike) continue; const w = g.segment.trim(); if (w.length > 1 && !STOP.has(w)) out.push(w); } }
    else s0.split(/[\s,.()]+/).forEach(w => { if (w.length > 1 && !STOP.has(w)) out.push(w); });
    return out;
  }
  function index(rows) {
    const docs = rows.map(({ k, text }) => { const tf = new Map(); const t = toks(text); t.forEach(w => tf.set(w, (tf.get(w) || 0) + 1)); return { k, tf, len: t.length }; });
    const df = new Map(); docs.forEach(d => d.tf.forEach((_, w) => df.set(w, (df.get(w) || 0) + 1)));
    const avg = docs.reduce((a, d) => a + d.len, 0) / (docs.length || 1);
    return { docs, df, avg, N: docs.length };
  }
  function rank(IDX, terms, keep) {
    const k1 = 1.2, b = 0.75;
    const res = [];
    IDX.docs.forEach(d => {
      if (keep && !keep(d.k)) return;
      let sc = 0; const matched = [];
      terms.forEach(w => {
        const f = d.tf.get(w); if (!f) return;
        const n = IDX.df.get(w);
        const idf = Math.log(1 + (IDX.N - n + 0.5) / (n + 0.5));
        sc += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / IDX.avg));
        matched.push(w);
      });
      if (sc > 0) res.push({ k: d.k, score: sc, matched });
    });
    return res.sort((x, y) => y.score - x.score);
  }

  // A1: the heading chain, minus a heading the chunk already starts with (part 1 of a clause opens with its own title)
  const headText = c => !opts.headers ? '' : (c.head || []).filter(h => !c.text.startsWith(h)).join(' ') + (opts.headers === 'section' ? ' ' + (c.sec || '') : '');
  const IDX = index(Object.keys(D.clauses).map(k => { const c = D.clauses[k]; return { k, text: c.ref + ' ' + headText(c) + ' ' + c.text }; }));

  // B2: colloquial words the graph already knows (event/factor synonyms) -> the node's name, which is closer to the wording
  const NODES = [...(D.events || []).map(n => ({ kind: 'event', n })), ...(D.factors || []).map(n => ({ kind: 'factor', n })),
    ...(D.definitions || []).map(n => ({ kind: 'definition', n }))];
  const GX = NODES.flatMap(({ n }) => (n.syn || []).filter(s => s.length > 1).map(s => [s.toLowerCase(), (n.name || n.term).replace(/\(.*?\)/g, ' ')]));
  function expand(query) {
    const q = String(query), lq = q.toLowerCase(), add = [];
    if (opts.expand !== 'none') QX.forEach(([a, b]) => { if (q.includes(a)) add.push(b); });
    if (opts.expand === 'graph') GX.forEach(([a, b]) => { if (lq.includes(a) && !add.includes(b)) add.push(b); });
    return { query: add.length ? q + ' ' + add.join(' ') : q, added: add };
  }
  function bm25(query, o) {
    o = o || {};
    const terms = [...new Set(toks(expand(query).query))];
    const keep = o.docs ? k => o.docs.includes(D.clauses[k].doc) : null;
    const hits = rank(IDX, terms, keep), top = o.top || 5;
    if (!(o.shared && o.shared.length)) return { terms, hits: hits.slice(0, top) };
    const isShared = h => o.shared.includes(D.clauses[h.k].doc);
    const own = hits.filter(h => !isShared(h)), floor = own.length ? own[0].score * opts.sharedFloor : 0;
    const extra = hits.filter(h => isShared(h) && h.score >= floor).slice(0, opts.sharedMax);
    return { terms, hits: [...own.slice(0, top), ...extra] };
  }

  // B1: BM25 over the graph's own nodes (name and synonyms twice, description once), a seed for entity linking when
  // no synonym matches the question word for word
  const NIDX = index(NODES.map(({ kind, n }) => { const names = [n.name || n.term, ...(n.syn || [])].join(' ');
    return { k: kind + ':' + n.id, text: names + ' ' + names + ' ' + (n.desc || '') }; }));
  function nodeSearch(query, o) {
    o = o || {};
    const kinds = o.kinds || ['event', 'factor', 'definition'];
    const terms = [...new Set(toks(query))];
    return rank(NIDX, terms, k => kinds.includes(k.slice(0, k.indexOf(':')))).slice(0, o.top || 5)
      .map(h => ({ kind: h.k.slice(0, h.k.indexOf(':')), id: h.k.slice(h.k.indexOf(':') + 1), score: h.score, matched: h.matched }));
  }

  // D1: how strongly a short text (a detail's name and description) shares the query's words, weighted by the
  // words' rarity in the corpus; 0 when nothing is shared
  function termScore(query, text) {
    const have = new Set(toks(text));
    return [...new Set(toks(expand(query).query))].reduce((a, w) => {
      if (!have.has(w)) return a;
      const n = IDX.df.get(w) || 0;
      return a + Math.log(1 + (IDX.N - n + 0.5) / (n + 0.5));
    }, 0);
  }

  // A2: reciprocal rank fusion (Cormack et al. 2009) of ranked id lists, k = 60
  function rrf(lists, k) {
    k = k || 60;
    const sc = new Map();
    lists.forEach(list => list.forEach((id, i) => sc.set(id, (sc.get(id) || 0) + 1 / (k + i + 1))));
    return [...sc.entries()].sort((a, b) => b[1] - a[1]).map(([id, score]) => ({ k: id, score }));
  }
  return { toks, expand, bm25, nodeSearch, termScore, rrf, opts };
}
