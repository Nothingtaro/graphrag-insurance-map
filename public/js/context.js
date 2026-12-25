// The retrieval side of GraphRAG (no DOM): the graph tools as pure functions, and build(text), which assembles the JSON
// context the page sends to Claude for one question. public/js/app.js runs it with hooks that move the graph on screen;
// ingest/eval_route.mjs runs the same code with no-op hooks, so the eval measures what the page really sends.
// Load in Node with new Function(src + ';return makeContext')().
//
// hooks (all optional): step(label) · allow(clauseIds) · search(bm25Result) · grant(plan, cov, status) · compare(cov)
//   · overview(plan) · terms(topic, plan|null) · outcome(plan, cov, ruleResult)
// deps: { router: makeRouter(D), search: makeSearch(D), rules?: makeRules(D) }
function makeContext(D, deps) {
  const { STATUS, KIND, KIND_VIA } = makeContext.LABELS;
  const RT = deps.router, S = deps.search, RL = deps.rules || null;
  const { resolvePlan, resolveCov, resolveTopic, route, norm } = RT;
  const TOPICS = D.topics || [], TERMS = D.terms || {};
  const plan = id => D.plans.find(p => p.id === id);
  const cov = id => D.coverages.find(c => c.id === id);
  const topic = id => TOPICS.find(t => t.id === id);
  const termOf = (pid, tid) => (TERMS[pid] || {})[tid];
  // documents no plan column uses (ประเภท 4 รวม พ.ร.บ., the 46/2567 endorsements, laws and regulations). A question
  // that names plans searches their documents plus the shared ones that go with them: docs[k].with lists those
  // documents (absent = all, [] = none, so it is found only by a search over every document)
  const SHARED = ((D.meta || {}).corpus_only || []).filter(k => D.docs[k]);
  const sharedWith = docs => SHARED.filter(k => !docs.includes(k) && (!D.docs[k].with || D.docs[k].with.some(d => docs.includes(d))));
  const NOOP = { step() {}, allow() {}, search() {}, grant() {}, compare() {}, overview() {}, terms() {}, outcome() {} };
  const hk = h => Object.assign({}, NOOP, h || {});

  // reverse index: clause -> where it is used in the graph
  const LINKS = {};
  const link = (k, l) => { (LINKS[k] = LINKS[k] || []); if (!LINKS[k].some(x => x.plan === l.plan && x.cov === l.cov && x.topic === l.topic && x.via === l.via)) LINKS[k].push(l); };
  D.plans.forEach(p => D.coverages.forEach(c => {
    const g = D.grants[p.id][c.id];
    g.clauses.forEach(k => link(k, { plan: p.id, cov: c.id, via: 'ข้อตกลงคุ้มครอง' }));
    g.details.forEach(d => D.details[d].clauses.forEach(k => link(k, { plan: p.id, cov: c.id, via: (KIND_VIA[D.details[d].kind] || '') + D.details[d].name })));
  }));
  D.plans.forEach(p => TOPICS.filter(t => termOf(p.id, t.id)).forEach(t => termOf(p.id, t.id).clauses.forEach(k => link(k, { plan: p.id, topic: t.id, via: 'เงื่อนไขทั่วไป' }))));
  const linksOut = k => (LINKS[k] || []).map(l => l.topic ? { plan_id: l.plan, topic_id: l.topic, via: l.via } : { plan_id: l.plan, coverage_id: l.cov, via: l.via });

  // cap per clause sent to Claude; keep equal to CLAUSE_CHAR_LIMIT in ingest/build_data.py (longest clause today: 910)
  const CLAUSE_CHAR_LIMIT = 1000;
  // A1: a chunk that does not open with its own heading (part 2+ of a long clause, a sub-clause) says what it belongs to
  const headingOf = c => (c.head || []).filter(h => !c.text.startsWith(h)).join(' › ') || undefined;
  const clauseOut = k => { const c = D.clauses[k]; return { clause_id: k, document: D.docs[c.doc].title, ref: c.ref, heading: headingOf(c), page: c.page,
    text: c.text.length > CLAUSE_CHAR_LIMIT ? c.text.slice(0, CLAUSE_CHAR_LIMIT) + '…' : c.text, meaning: c.plain }; };
  const detailOut = id => { const d = D.details[id]; return { id, type: KIND[d.kind], name: d.name, description: d.desc, exception_to: d.exceptionOf || null, clause_ids: d.clauses }; };
  // B19 (ingest/interp_review.py): a reading accepted or confirmed is answered directly; "keep" still says what it depends on
  const needsConfirm = n => n.interp && (n.interp_status === 'keep' || !n.interp_status) ? (n.interp_note || n.interp) : null;

  // C3: a detail's template = its id without the document suffix; the same template is the same condition in another wording
  const SUFFIX = /_(t1|t2|t3|t5|t4|ev1|ev2|ev3|cmi)$/;
  const template = id => id.replace(SUFFIX, '');

  // D1: kinds every question about a coverage needs; the others (exclusions, exceptions, benefits, notes) are sent only
  // when the question points at them, and are otherwise listed by name in other_details
  const ALWAYS = new Set(['cond', 'ded', 'why']);
  // termScore: about one rare word shared with the question. Picked on M1 (eval_retrieval.mjs --context): 7 → 4 keeps
  // the gold clause text for 113/121 queries instead of 110, at 19.4K characters of context instead of 17.0K (26.1K unpruned)
  const DETAIL_MIN = 4;
  // keep: details sent (description + citable clause ids) · hot: the ones the question points at, whose clause text is
  // sent in full too · rest: listed by name only
  function pick(ids, focus) {
    if (!focus) return { keep: ids, rest: [], hot: new Set(ids) };
    const pointed = id => {
      const d = D.details[id];
      // the reason a coverage is missing ('why') is the answer itself
      return d.kind === 'why' || focus.details.has(id) || d.clauses.some(k => focus.clauses.has(k))
        || S.termScore(focus.query, d.name + ' ' + d.desc) >= DETAIL_MIN;
    };
    const hot = new Set(ids.filter(pointed));
    // an exclusion and its exception travel together
    ids.forEach(id => { const x = D.details[id].exceptionOf; if (x && (hot.has(id) || hot.has(x)) && ids.includes(x)) { hot.add(id); hot.add(x); } });
    const keep = new Set([...hot, ...ids.filter(id => ALWAYS.has(D.details[id].kind))]);
    return { keep: ids.filter(id => keep.has(id)), rest: ids.filter(id => !keep.has(id)), hot };
  }

  const T = {
    searchChunks({ query, plan: pl, plans: pls }, h) {
      h = hk(h);
      const p = pl ? resolvePlan(pl) : null;
      // `plans` is internal (build): several named plans -> search only their documents
      const named = p ? [plan(p).doc] : (pls && pls.length ? [...new Set(pls.map(x => plan(x).doc))] : null);
      // no plan named: every document, still with the corpus-only ones after the policy wordings' top 5
      const extra = named ? sharedWith(named) : SHARED;
      const docs = named ? [...named, ...extra] : null;
      const r = S.bm25(query, { docs, shared: extra, top: 5 });   // the plans' top 5, then up to 3 from the shared documents
      h.step('ค้นข้อความ: "' + query + '"' + (named ? ' ใน' + named.map(d => D.docs[d].title).join(', ') + (extra.length ? ' และเอกสารประกอบ' : '') : ''));
      h.search(r);
      h.allow(r.hits.map(x => x.k));
      return { query_terms: r.terms, hits: r.hits.map(x => ({ ...clauseOut(x.k), score: +x.score.toFixed(2), graph_links: linksOut(x.k) })) };
    },
    policyTerms({ topic: tp, plan: pl }, h) {
      h = hk(h);
      const t = resolveTopic(tp), p = pl ? resolvePlan(pl) : null;
      h.step('ดูเงื่อนไขทั่วไป: ' + topic(t).name + (p ? ' ของ' + plan(p).name : ' ทุกแผน'));
      if (p) {
        const x = termOf(p, t);
        if (!x) return { topic_id: t, topic: topic(t).name, plan_id: p, plan: plan(p).name, found: false, note: topic(t).absent || 'เงื่อนไขของแผนนี้ไม่มีเรื่องนี้' };
        h.allow(x.clauses);
        h.terms(t, p);
        return { topic_id: t, topic: topic(t).name, plan_id: p, plan: plan(p).name, summary: x.sum, clauses: x.clauses.map(clauseOut) };
      }
      const groups = new Map();
      D.plans.forEach(pp => { const x = termOf(pp.id, t), k = x ? x.sum : ''; if (!groups.has(k)) groups.set(k, { plans: [], x }); groups.get(k).plans.push(pp.name); });
      // three clauses per wording keep a topic with several wordings small; a topic whose one summary fits every plan it
      // covers (the tariff topics) says how many it needs in `cite`
      const by_plan = [...groups.values()].map(gp => gp.x
        ? { plans: gp.plans, summary: gp.x.sum, clauses: gp.x.clauses.slice(0, topic(t).cite || 3).map(clauseOut) }
        : { plans: gp.plans, summary: topic(t).absent || 'ไม่มีเรื่องนี้ในเงื่อนไขของแผน' });
      h.allow(by_plan.flatMap(o => (o.clauses || []).map(c => c.clause_id)));
      return { topic_id: t, topic: topic(t).name, by_plan };
    },
    planOverview({ plan: pl }, h) {
      h = hk(h);
      const p = resolvePlan(pl);
      h.step('ดูภาพรวมแผน ' + plan(p).name);
      h.overview(p);
      return { plan_id: p, plan: plan(p).name, description: plan(p).desc || '', coverages: D.coverages.map(c => ({ coverage_id: c.id, name: c.name, status: STATUS[D.grants[p][c.id].s] })) };
    },
    // focus (build only, D1): { query, details: Set, clauses: Set } -> send only the details the question points at
    coverage({ plan: pl, coverage: cv, focus }, h) {
      h = hk(h);
      const p = resolvePlan(pl), c = resolveCov(cv), g = D.grants[p][c];
      h.step('เดินจาก ' + plan(p).name + ' ไป ' + cov(c).name);
      h.grant(p, c, g.s);
      const { keep, rest, hot } = pick(g.details, focus);
      const clauses = [...new Set([...g.clauses, ...keep.flatMap(d => D.details[d].clauses)])];
      const full = new Set([...g.clauses, ...keep.filter(d => hot.has(d)).flatMap(d => D.details[d].clauses)]);
      h.allow(clauses);
      const out = { plan_id: p, plan: plan(p).name, coverage_id: c, coverage: cov(c).name, status: STATUS[g.s], summary: g.sum,
        details: keep.map(detailOut), clauses: clauses.filter(k => full.has(k)).map(clauseOut) };
      if (rest.length) out.other_details = rest.map(id => KIND[D.details[id].kind] + ': ' + D.details[id].name);
      return out;
    },
    comparePlans({ coverage: cv }, h) {
      h = hk(h);
      const c = resolveCov(cv);
      h.step('เทียบเรื่อง ' + cov(c).name + ' ทุกแผน');
      h.compare(c);
      // details are listed most relevant first; the first two carry the clauses the summary rests on, so the answer can cite them
      return { coverage_id: c, coverage: cov(c).name, plans: D.plans.map(p => {
        const g = D.grants[p.id][c], basis = g.details.slice(0, 2).map(d => ({ name: D.details[d].name, clause_ids: D.details[d].clauses }));
        h.allow([...g.clauses, ...basis.flatMap(b => b.clause_ids)]);
        return { plan_id: p.id, plan: p.name, status: STATUS[g.s], summary: g.sum, basis };
      }) };
    },
    // C3: what differs between two plans, per coverage, by detail template
    diffPlans({ plan_a, plan_b, coverages }, h) {
      h = hk(h);
      const a = resolvePlan(plan_a), b = resolvePlan(plan_b);
      const covs = coverages && coverages.length ? coverages.map(resolveCov) : D.coverages.map(c => c.id);
      h.step('เทียบ ' + plan(a).name + ' กับ ' + plan(b).name);
      const lite = id => ({ type: KIND[D.details[id].kind], name: D.details[id].name, clause_ids: D.details[id].clauses });
      const identical = [], diffs = [];
      covs.forEach(c => {
        const ga = D.grants[a][c], gb = D.grants[b][c];
        const A = new Map(ga.details.map(id => [template(id), id])), B = new Map(gb.details.map(id => [template(id), id]));
        const onlyA = [...A.keys()].filter(t => !B.has(t)).map(t => A.get(t)), onlyB = [...B.keys()].filter(t => !A.has(t)).map(t => B.get(t));
        const wording = [...A.keys()].filter(t => B.has(t) && D.details[A.get(t)].desc !== D.details[B.get(t)].desc)
          .map(t => ({ name: D.details[A.get(t)].name, [plan(a).name]: D.details[A.get(t)].desc, [plan(b).name]: D.details[B.get(t)].desc,
            clause_ids: [...D.details[A.get(t)].clauses, ...D.details[B.get(t)].clauses] }));
        if (ga.s === gb.s && !onlyA.length && !onlyB.length && !wording.length) { identical.push(cov(c).name); return; }
        diffs.push({ coverage_id: c, coverage: cov(c).name, status: { [plan(a).name]: STATUS[ga.s], [plan(b).name]: STATUS[gb.s] },
          ['only_in_' + a]: onlyA.map(lite), ['only_in_' + b]: onlyB.map(lite), wording_differs: wording, same_conditions: [...A.keys()].filter(t => B.has(t)).length });
      });
      h.allow(diffs.flatMap(d => [...d['only_in_' + a], ...d['only_in_' + b], ...d.wording_differs].flatMap(x => x.clause_ids)));
      return { plan_a: a, plan_b: b, differences: diffs, identical };
    },
    searchTerms({ keyword }, h) {
      h = hk(h);
      const n = norm(keyword);
      h.step('ค้นคำว่า "' + keyword + '"');
      const details = Object.keys(D.details).filter(id => !id.startsWith('base_') && norm(D.details[id].name + D.details[id].desc).includes(n)).slice(0, 8).map(id => ({
        ...detailOut(id),
        used_in: D.plans.flatMap(p => D.coverages.filter(c => D.grants[p.id][c.id].details.includes(id)).map(c => ({ plan_id: p.id, coverage_id: c.id })))
      }));
      const clauses = Object.keys(D.clauses).filter(k => norm(D.clauses[k].text + D.clauses[k].ref).includes(n)).slice(0, 6).map(clauseOut);
      h.allow([...details.flatMap(d => d.clause_ids), ...clauses.map(c => c.clause_id)]);
      return { details, clauses };
    },
    clause({ clause_id }, h) {
      h = hk(h);
      if (!D.clauses[clause_id]) throw new Error('ไม่พบ clause ' + clause_id);
      h.step('อ่าน ' + D.clauses[clause_id].ref);
      h.allow([clause_id]);
      return clauseOut(clause_id);
    }
  };

  // B1: when no synonym matched, the best-matching event/factor by text similarity, if it is clearly ahead
  const NODE_MIN = 9, NODE_MARGIN = 1.3;
  function suggestNodes(text) {
    const hits = S.nodeSearch(text, { kinds: ['event', 'factor'], top: 2 });
    if (!hits.length || hits[0].score < NODE_MIN || (hits[1] && hits[0].score < hits[1].score * NODE_MARGIN)) return [];
    return [hits[0]];
  }

  // C4: definitions used by the clauses the answer rests on (text hits and graph facts), rarest first; a term used by more
  // than DEF_COMMON of all clauses (ตาราง) explains nothing in particular
  const DEF_USES = {}, N_CLAUSES = Object.keys(D.clauses).length, DEF_COMMON = 0.05;
  Object.values(D.clauses).forEach(c => (c.defs || []).forEach(id => { DEF_USES[id] = (DEF_USES[id] || 0) + 1; }));
  function usedDefinitions(sent, skip, inDocs) {
    const count = new Map();
    sent.forEach(k => ((D.clauses[k] || {}).defs || []).forEach(id => {
      if (!skip.has(id) && DEF_USES[id] / N_CLAUSES <= DEF_COMMON) count.set(id, (count.get(id) || 0) + 1); }));
    return [...count.entries()].map(([id, n]) => [id, n * Math.log(N_CLAUSES / DEF_USES[id])]).sort((x, y) => y[1] - x[1]).slice(0, 2)
      .map(([id]) => { const d = D.definitions.find(x => x.id === id); const k = d.clauses.find(inDocs) || d.clauses[0];
        return { term: d.term, meaning: d.desc, clause_id: k }; });
  }

  // D2: the graph paths behind the context, written out before generation (plan -> coverage -> condition -> clause)
  const QUIET = new Set([KIND.ben, KIND.note]);
  function evidencePaths(ctx, scen, focus) {
    const out = [];
    const focused = d => focus && (focus.details.has(d.id) || d.clause_ids.some(k => focus.clauses.has(k)));
    const cite = ks => ks[0] ? ' → [[' + ks[0] + ']]' : '';
    (ctx.rule_eval || []).forEach(r => out.push(r.plan + ' → ' + r.coverage + ' → ผลตามข้อเท็จจริงที่ให้มา: ' + r.outcome_text));
    (ctx.graph_facts || []).forEach(g => {
      const head = g.plan + ' → ' + g.coverage + ' [' + g.status + ']';
      const ds = g.details.filter(d => focused(d) || !QUIET.has(d.type)).sort((a, b) => focused(b) - focused(a)).slice(0, 4);
      if (!ds.length) out.push(head + cite(g.clauses.map(c => c.clause_id)));
      ds.forEach(d => out.push(head + ' → ' + d.type + ': ' + d.name + cite(d.clause_ids)));
    });
    scen.forEach(([kind, n, related]) => {
      const byTpl = new Map();
      related.forEach(d => { const t = template(d.id); if (!byTpl.has(t)) byTpl.set(t, { d, plans: [] });
        D.plans.forEach(p => { if (D.coverages.some(c => D.grants[p.id][c.id].details.includes(d.id)) && !byTpl.get(t).plans.includes(p.name)) byTpl.get(t).plans.push(p.name); }); });
      [...byTpl.values()].slice(0, 2).forEach(({ d, plans }) => out.push(kind + ': ' + n.name + ' → ' + d.type + ': ' + d.name
        + (plans.length ? ' (' + plans.slice(0, 4).join(', ') + (plans.length > 4 ? ' …' : '') + ')' : '') + cite(d.clause_ids)));
    });
    return [...new Set(out)].slice(0, 10);
  }

  // Q4: a long clause is cut into parts (t1_s1_7_2_p1 ...), and the part that answers is often the one after the part that
  // was found. On M1 (eval_retrieval.mjs --context) the next part of up to 2 clauses already sent brings the gold text in
  // for 134/146 questions instead of 131, at about 1,000 characters; three more search hits instead give 132 at 1,700
  const nextPart = k => { const m = /^(.*_p)(\d+)$/.exec(k), n = m && m[1] + (+m[2] + 1); return n && D.clauses[n] ? n : null; };
  function textsIn(o, out) {
    if (Array.isArray(o)) o.forEach(x => textsIn(x, out));
    else if (o && typeof o === 'object') { if (o.clause_id && o.text) out.push(o.clause_id); Object.values(o).forEach(x => textsIn(x, out)); }
    return out;
  }
  // text hits first, best match first; then the clauses the graph brought
  function continued(ctx, max) {
    const sent = [...new Set([...ctx.text_hits.map(x => x.clause_id), ...textsIn(ctx, [])])], out = [];
    sent.forEach(k => { const n = nextPart(k); if (n && out.length < max && !sent.includes(n) && !out.some(x => x.clause_id === n)) out.push({ after: k, ...clauseOut(n) }); });
    return out;
  }
  // Q4: the same clause can be a text hit, a condition of the coverage and part of the scenario. Its text is sent once, in
  // the most trusted place; elsewhere only its id and name stay. The same goes for a condition's description.
  const HOME = ['graph_facts', 'policy_terms', 'comparisons', 'scenario', 'definitions', 'deadlines', 'recovery', 'vehicle', 'text_hits', 'continued'];
  function sendOnce(ctx) {
    const clauses = new Set(), details = new Set();
    const once = o => {
      if (Array.isArray(o)) return o.map(once);
      if (!o || typeof o !== 'object') return o;
      if (o.clause_id && o.text) {
        if (clauses.has(o.clause_id)) { const { document, heading, page, text, meaning, ...rest } = o; return rest; }
        clauses.add(o.clause_id);
      } else if (o.description && D.details[o.id]) {
        if (details.has(o.id)) return { id: o.id, type: o.type, name: o.name };
        details.add(o.id);
      }
      return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, once(v)]));
    };
    const keys = Object.keys(ctx), done = {};
    [...HOME.filter(k => keys.includes(k)), ...keys.filter(k => !HOME.includes(k))].forEach(k => { done[k] = once(ctx[k]); });
    keys.forEach(k => { ctx[k] = done[k]; });
  }

  // build(text): the page-side retrieval for one question (one Claude call, no tools needed)
  // opt.carry = makeSituation().merge(...): the question filled in from the conversation (route, facts, search text)
  function build(text, h, opt) {
    // B1 (suggest) on: on the paraphrase set (M2) it added 7 right nodes (6 on held-out items), 0 wrong, 2 near misses
    h = hk(h); opt = Object.assign({ prune: true, paths: true, definitions: true, suggest: true, diff: true, rules: true, siblings: 2, once: true }, opt || {});
    const allowed = new Set(), allow0 = h.allow;
    h.allow = ids => { ids.forEach(k => allowed.add(k)); allow0(ids); };
    const carry = opt.carry || null, query = carry ? carry.query : text, unsure = carry ? carry.unsure : [];
    const R = carry ? carry.R : route(text), { plans: plansIn, covs: covsIn, topics: topicsIn, flags, vehicle } = R;
    const ctx = {};
    if (carry && carry.carried.length) {
      ctx.from_conversation = carry.carried;
      h.step('ใช้ข้อมูลจากที่คุยไว้: ' + carry.carried.join(', '));
    }
    // phase B nodes: keep only what belongs to the plans asked about (all plans when none is named)
    const docsIn = plansIn.length ? (ds => new Set([...ds, ...sharedWith(ds)]))(plansIn.map(p => plan(p).doc)) : null;
    const inDocs = k => !docsIn || docsIn.has(D.clauses[k].doc);
    const clausesOf = (ks, n) => { const out = ks.filter(inDocs).slice(0, n); h.allow(out); return out.map(clauseOut); };
    const detailsOf = ids => ids.filter(id => D.details[id] && D.details[id].clauses.some(inDocs)).slice(0, 8)
      .map(id => { h.allow(D.details[id].clauses.filter(inDocs)); return detailOut(id); });
    const nodeOf = (kind, id) => kind === 'event' ? D.events.find(e => e.id === id) : D.factors.find(f => f.id === id);
    let found = [...R.events.map(id => ['เหตุการณ์', nodeOf('event', id), null]), ...R.factors.map(id => ['ปัจจัย', nodeOf('factor', id), null])];
    // a question about a general policy topic (cancel, transfer, NCB) or a definition has no scenario to fill in
    const suggested = opt.suggest && !found.length && !R.offtopic && !R.topics.length && !R.definitions.length && query === text ? suggestNodes(text) : [];
    found = found.concat(suggested.map(s => [s.kind === 'event' ? 'เหตุการณ์' : 'ปัจจัย', nodeOf(s.kind, s.id), 'text_similarity']));
    const scen = [];
    if (found.length) {
      ctx.scenario = found.slice(0, 4).map(([kind, n, by]) => {
        const related = detailsOf(n.details); scen.push([kind, n, related]);
        return { kind, type: n.type || 'event', name: n.name, description: n.desc, matched_by: by || undefined,
          needs_confirmation: needsConfirm(n), related, clauses: clausesOf(n.clauses, 3) };
      });
      h.step('เข้าใจเหตุการณ์: ' + found.map(([, n, by]) => n.name + (by ? ' (จากความคล้ายของข้อความ)' : '')).join(', '));
    }
    if (R.definitions.length) ctx.definitions = R.definitions.slice(0, 3).map(id => { const d = D.definitions.find(x => x.id === id);
      return { term: d.term, description: d.desc, needs_confirmation: needsConfirm(d), clauses: clausesOf(d.clauses, 2) }; });
    if (R.deadlines) ctx.deadlines = D.deadlines.filter(d => d.clauses.some(inDocs)).map(d => ({ kind: d.kind, who: d.who, when: d.when, what: d.what,
      note: d.note || null, clauses: clausesOf(d.clauses, 1) }));
    if (R.recovery) ctx.recovery = D.recovery.filter(r => r.clauses.some(inDocs)).map(r => ({ name: r.name, direction: r.dir, description: r.desc,
      clauses: clausesOf(r.clauses, 1) }));
    if (vehicle) {
      ctx.vehicle = vehicle;
      const k = vehicle.definition_clause;
      // cite the EV definition whenever the car decides (or may decide) which wording applies
      if (k && (flags.includes('not_bev') || flags.includes('ask_vehicle') || vehicle.cars.length)) { ctx.vehicle.definition = clauseOut(k); h.allow([k]); }
      const car = vehicle.cars.map(c => c.name).join(', ') || (vehicle.unknown_words.length ? vehicle.unknown_words.join(' ') + ' (ไม่รู้จัก)' : 'รถ');
      h.step('ระบุรถ: ' + car + (vehicle.electric === true ? ' → รถไฟฟ้าล้วน ใช้เงื่อนไข EV' : vehicle.electric === false ? ' → ไม่ใช่รถไฟฟ้าล้วน ใช้เงื่อนไขปกติ' : ' → ยังไม่รู้ว่าเป็นรถไฟฟ้าล้วนหรือไม่'));
    }
    if (flags.length) ctx.flags = flags;
    if (R.qtype.length) ctx.question_type = R.qtype;
    // only part of the question is outside the data (a fully out-of-scope one never reaches here, see ask() in app.js)
    if (R.oos) {
      const o = D.out_of_scope.find(x => x.id === R.oos.id);
      ctx.out_of_scope = { kind: o.kind, topic: o.name, note: o.note || o.reply.split('\n')[0] };
      h.step('ส่วนที่อยู่นอกข้อมูล: ' + o.name);
    }
    const entries = { cars: vehicle ? vehicle.cars.map(c => c.id) : [], events: found.filter(f => !f[1].type).map(f => f[1].id), factors: found.filter(f => f[1].type).map(f => f[1].id) };
    ctx.text_hits = T.searchChunks({ query, plan: plansIn.length === 1 ? plansIn[0] : undefined, plans: plansIn }, h).hits;
    const covLinks = x => (x.graph_links || []).filter(l => l.coverage_id);
    let grants = [];
    // coverage-major: if the cap below cuts anything, whole comparisons survive and every named plan keeps some coverages
    if (plansIn.length && covsIn.length) covsIn.forEach(c => plansIn.forEach(p => grants.push([p, c])));
    else if (plansIn.length && !topicsIn.length) {
      ctx.plan_overview = plansIn.map(p => T.planOverview({ plan: p }, h));
      ctx.text_hits.forEach(x => covLinks(x).forEach(l => { if (plansIn.includes(l.plan_id)) grants.push([l.plan_id, l.coverage_id]); }));
    } else if (covsIn.length) {
      ctx.comparisons = covsIn.map(c => T.comparePlans({ coverage: c }, h));
    } else if (!topicsIn.length && ctx.text_hits[0] && covLinks(ctx.text_hits[0]).length && covLinks(ctx.text_hits[0]).length <= 3) {
      covLinks(ctx.text_hits[0]).forEach(l => grants.push([l.plan_id, l.coverage_id]));
    }
    // general terms (discounts, cancellation, transfer ...): one plan if named, else every plan grouped by wording
    if (topicsIn.length) ctx.policy_terms = topicsIn.slice(0, 3).flatMap(t => plansIn.length
      ? plansIn.map(p => T.policyTerms({ topic: t, plan: p }, h))
      : [T.policyTerms({ topic: t }, h)]);
    const seen = new Set();
    grants = grants.filter(([p, c]) => { const k = p + c; if (seen.has(k)) return false; seen.add(k); return true; });
    // 9 = 3 plans x 3 coverages; anything beyond is listed so the model does not read it as missing data
    // other paths guess pairs from text hits, so keep them small
    const explicit = plansIn.length && covsIn.length, cap = explicit ? 9 : 4;
    if (explicit && grants.length > cap) ctx.omitted = grants.slice(cap).map(([p, c]) => plan(p).name + ' / ' + cov(c).name);
    grants = grants.slice(0, cap);
    // D1: the details the question points at: those of the events/factors found, and those whose clauses the text search hit
    const focus = opt.prune ? { query, details: new Set(found.flatMap(([, n]) => n.details)), clauses: new Set(ctx.text_hits.map(x => x.clause_id)) } : null;
    ctx.graph_facts = grants.map(([p, c]) => T.coverage({ plan: p, coverage: c, focus }, h));
    // C3: two plans side by side -> what differs between them, by condition template
    if (opt.diff && plansIn.length === 2 && (covsIn.length || R.qtype.includes('compare'))) ctx.plan_diff = T.diffPlans({ plan_a: plansIn[0], plan_b: plansIn[1], coverages: covsIn }, h);
    // C1/C2: conditions evaluated on the facts the question states; what is still unknown and would change the result
    if (opt.rules && RL && grants.length) {
      const facts = carry ? carry.facts : RL.factsFrom(R, text);
      // the details explain() names: their rules decide the result, and their clauses are cited
      const named = r => [...r.applied, ...r.restored, ...r.unknown.map(x => x.id), ...r.lifted.flatMap(x => [x.id, x.by]),
        ...r.deductibles.map(x => x.id), ...r.cleared.map(x => x.id), ...r.limits.map(x => x.id), ...r.recourse.map(x => x.id || x)];
      // an evaluation answers this question only when the question names its coverage, or the facts it states change that
      // coverage's result. Otherwise a question that names only a plan gets every coverage whose rules always fire
      // (flood's 1,000 deductible), and the prompt tells Claude to trust rule_eval
      const sig = r => JSON.stringify([r.outcome, r.applied, r.restored, r.unknown.map(x => x.id), r.deductibles.map(x => x.id + ':' + x.amount),
        r.cleared.map(x => x.id), r.limits.map(x => x.id), r.recourse.map(x => x.id || x)]);
      const relevant = (p, c, r) => covsIn.includes(c) || sig(r) !== sig(RL.evaluate({ plan: p, cov: c, facts: {} }));
      const evals = grants.map(([p, c]) => [p, c, RL.evaluate({ plan: p, cov: c, facts })])
        .filter(([, , r]) => r.applied.length || r.restored.length || r.lifted.length || r.unknown.length || r.missing.length
          || r.deductibles.length || r.cleared.length || r.limits.length || r.recourse.length)
        .filter(([p, c, r]) => relevant(p, c, r));
      if (evals.length) {
        const given = Object.keys(facts).filter(id => (D.facts || []).some(f => f.id === id));
        if (given.length) ctx.facts_stated = given.map(id => ({ fact: D.facts.find(f => f.id === id).name, value: facts[id] }));
        ctx.rule_eval = evals.map(([p, c, r]) => { const lines = RL.explain(r);
          return { plan: plan(p).name, coverage: cov(c).name, outcome: r.outcome, outcome_text: lines[0] || '', reasoning: lines.slice(1),
            missing_facts: r.missing.filter(m => !unsure.includes(m.id)).slice(0, 2).map(m => m.ask) }; });
        evals.forEach(([p, c, r]) => h.outcome(p, c, r));
        h.allow(evals.flatMap(([, , r]) => named(r).flatMap(id => (D.details[id] || { clauses: [] }).clauses)));
      }
    }
    // C4: definitions the sent clauses rely on (term + meaning; the clause can be cited)
    if (opt.definitions) {
      const skip = new Set(R.definitions);
      // the routed definitions are already in ctx.definitions
      const focal = [...ctx.text_hits.map(x => x.clause_id), ...ctx.graph_facts.flatMap(g => g.clauses.map(c => c.clause_id))];
      const used = usedDefinitions(focal, skip, inDocs);
      if (used.length) { ctx.definitions_used = used; h.allow(used.map(d => d.clause_id)); }
    }
    if (opt.paths) { const p = evidencePaths(ctx, scen, focus); if (p.length) ctx.evidence_paths = p; }
    if (opt.siblings) { const more = continued(ctx, opt.siblings); if (more.length) { ctx.continued = more; h.allow(more.map(c => c.clause_id)); } }
    if (opt.once) sendOnce(ctx);
    return { ctx, R, entries, allowed: [...allowed],
      linked: plansIn.length + covsIn.length + topicsIn.length + found.length + R.definitions.length > 0 || !!vehicle || R.deadlines || R.recovery };
  }

  return { T, build, LINKS, linksOut, clauseOut, detailOut, needsConfirm, termOf, template };
}
makeContext.LABELS = {
  STATUS: { C: 'คุ้มครอง', K: 'คุ้มครองแบบมีเงื่อนไข', N: 'ไม่คุ้มครอง' },
  KIND: { cond: 'เงื่อนไข', ded: 'ค่าเสียหายส่วนแรก', excl: 'ข้อยกเว้น', exc: 'ข้อยกเว้นใช้ไม่ได้เมื่อ', why: 'เหตุที่ไม่คุ้มครอง', note: 'หมายเหตุ', ben: 'สิทธิที่ได้รับ' },
  KIND_VIA: { cond: 'เงื่อนไข: ', ded: 'ส่วนแรก: ', excl: 'ข้อยกเว้น: ', exc: 'ข้อยกเว้นใช้ไม่ได้เมื่อ: ', why: 'เหตุที่ไม่คุ้มครอง: ', note: 'หมายเหตุ: ', ben: 'สิทธิ: ' }
};
