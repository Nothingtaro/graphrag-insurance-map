// C1/C2: evaluates the when/effect rules that ingest/knowledge/rules.py attaches to graph details
// (DATA.details[id].rule, facts in DATA.facts). No DOM in here, so eval/eval_rules.mjs runs exactly the code the page runs.
//   factsFrom(R, text)               facts a question states: {factId: true|false}; R = route(text) result or the router
//   evaluate({ plan, cov, facts })   outcome of one plan x coverage cell, with what decided it and what to ask back
//   explain(result)                  short Thai lines for the LLM context
//   cases(result)                    what follows from each answer to what is still unknown: "ถ้า ... และ ...: ผล"
//   stated(id, value)                a fact in words, on the side it was stated
// eslint-disable-next-line no-unused-vars
function makeRules(D) {
  const FACTS = D.facts || [];
  const FACT = Object.fromEntries(FACTS.map(f => [f.id, f]));
  const rule = id => (D.details[id] && D.details[id].rule) || null;
  const lifts = id => !!(rule(id) && rule(id).effect.of);
  const norm = x => String(x || '').toLowerCase().replace(/\s+/g, '');

  // ---------- three-valued (Kleene) logic: true / false / null = unknown ----------
  const and = xs => xs.includes(false) ? false : xs.includes(null) ? null : true;
  const or = xs => xs.includes(true) ? true : xs.includes(null) ? null : false;
  const not = x => x === null ? null : !x;
  function ev(w, v) {
    if (typeof w === 'string') return v[w] === undefined ? null : v[w];
    if (w.all) return and(w.all.map(x => ev(x, v)));
    if (w.any) return or(w.any.map(x => ev(x, v)));
    return not(ev(w.not, v));
  }
  // does a stated value make one of the literals of w true? (only then does an exclude/deductible/limit rule count)
  function lit(w, v, neg) {
    if (typeof w === 'string') return v[w] === !neg;
    if (w.all || w.any) return (w.all || w.any).some(x => lit(x, v, neg));
    return lit(w.not, v, !neg);
  }
  function factsOf(w, out) {
    out = out || [];
    if (typeof w === 'string') { if (!out.includes(w)) out.push(w); } else (w.all || w.any || [w.not]).forEach(x => factsOf(x, out));
    return out;
  }

  // ---------- stated values: given > implied by given > set by the coverage > implied by that ----------
  function resolve(given, covId) {
    const v = {};
    Object.entries(given || {}).forEach(([k, x]) => { if (FACT[k] && typeof x === 'boolean') v[k] = x; });
    const spread = () => {
      for (let changed = true; changed;) {
        changed = false;
        FACTS.forEach(f => {
          if (v[f.id] !== true) return;
          Object.entries(f.implies || {}).forEach(([k, x]) => { if (v[k] === undefined) { v[k] = x; changed = true; } });
        });
      }
    };
    spread();
    FACTS.forEach(f => { const x = (f.by_cov || {})[covId]; if (x !== undefined && v[f.id] === undefined) v[f.id] = x; });
    spread();
    return v;
  }

  function grantOf(planId, covId) {
    const g = (D.grants[planId] || {})[covId];
    if (!g) throw new Error('ไม่พบช่อง ' + planId + ' × ' + covId);
    return g;
  }

  // one evaluation of a cell on stated values v
  function run(g, v) {
    // inside a rule that counts, an unstated closed fact (open: false) is taken as false; open ones stay unknown
    const w = { ...v };
    FACTS.forEach(f => { if (w[f.id] === undefined && !f.open) w[f.id] = false; });
    const ids = g.details.filter(rule);
    const base = {}, play = {};
    ids.filter(id => !lifts(id)).forEach(id => {
      play[id] = lit(rule(id).when, v);
      base[id] = play[id] ? ev(rule(id).when, w) : false;
    });
    // restore / recourse rules count when a detail they lift applies or may apply
    const lifters = ids.filter(lifts);
    lifters.forEach(id => {
      play[id] = rule(id).effect.of.some(t => base[t] === true || base[t] === null);
      base[id] = play[id] ? ev(rule(id).when, w) : false;
    });
    const eff = {}, lifted = [];
    ids.forEach(id => {
      if (lifts(id)) { eff[id] = base[id]; return; }
      const by = lifters.filter(l => rule(l).effect.of.includes(id));
      eff[id] = and([base[id], not(or(by.map(l => base[l])))]);
      by.forEach(l => {
        const s = and([base[id], base[l]]);
        if (s !== false) lifted.push({ id, by: l, recourse: rule(l).effect.type === 'recourse', status: s === true ? 'yes' : 'unknown' });
      });
    });
    const typeOf = id => rule(id).effect.type;
    const st = x => x === true ? 'applies' : 'unknown';
    const deductibles = ids.filter(id => typeOf(id) === 'deductible' && eff[id] !== false).map(id => {
      const e = rule(id).effect;
      const times = e.each ? Math.max(1, rule(id).when.any.filter(x => ev(x, w) === true).length) : 1;
      return { id, amount: e.amount * times, times, status: st(eff[id]) };
    });
    const limits = ids.filter(id => typeOf(id) === 'limit' && eff[id] !== false)
      .map(id => ({ id, amount: rule(id).effect.amount || null, status: st(eff[id]) }));
    const recourse = lifted.filter(x => x.recourse).map(x => ({ id: x.by, of: x.id, status: x.status === 'yes' ? 'applies' : 'unknown' }));
    const excl = ids.filter(id => typeOf(id) === 'exclude').map(id => eff[id]);
    // an endorsement the user has bought covers what the plan itself does not
    const extended = ids.some(id => typeOf(id) === 'extend' && eff[id] === true);
    let outcome;
    if (g.s === 'N' && !extended) outcome = 'not_covered';
    else if (excl.includes(true)) outcome = 'excluded';
    else if (excl.includes(null)) outcome = 'depends';
    else if (g.s !== 'C' || deductibles.length || limits.length || recourse.length) outcome = 'covered_with_conditions';
    else outcome = 'covered';
    return { ids, base, play, eff, w, lifted, deductibles, limits, recourse, outcome };
  }

  // a fingerprint of everything a fact could change, to count what flips
  const sig = x => x.ids.map(id => id + ':' + x.eff[id]).concat(x.deductibles.map(d => d.id + '=' + d.amount));

  function evaluate({ plan, cov, facts }) {
    const g = grantOf(plan, cov);
    const v = resolve(facts, cov);
    const x = run(g, v);
    const given = Object.fromEntries(Object.entries(facts || {}).filter(([k, b]) => FACT[k] && typeof b === 'boolean'));
    const out = { plan, cov, status: g.s, outcome: x.outcome, given, facts: v, applied: [], restored: [], lifted: x.lifted,
      deductibles: x.deductibles, limits: x.limits, recourse: x.recourse, cleared: [], unknown: [], missing: [] };
    if (x.outcome === 'not_covered') return out;
    x.ids.forEach(id => {
      const fired = lifts(id) ? x.lifted.some(l => l.by === id && l.status === 'yes') : x.eff[id] === true;
      if (fired) out.applied.push(id);
      if (x.play[id] && x.eff[id] === null) out.unknown.push({ id, type: rule(id).effect.type });
      // a deductible the case raised and a stated fact settled as not owed: worth saying, not only leaving out
      if (x.play[id] && x.base[id] === false && rule(id).effect.type === 'deductible') out.cleared.push({ id, amount: rule(id).effect.amount });
    });
    out.restored = [...new Set(x.lifted.filter(l => l.status === 'yes').map(l => l.id))];
    // C2: open facts left unknown in a rule that counts; keep those whose value flips a result, most flips first
    const cand = [];
    x.ids.filter(id => x.play[id] && x.base[id] === null)
      .forEach(id => factsOf(rule(id).when).forEach(f => { if (x.w[f] === undefined && !cand.includes(f)) cand.push(f); }));
    const ranked = cand.map((f, i) => {
      const [a, b] = [true, false].map(val => run(g, resolve({ ...facts, [f]: val }, cov)));
      const sa = sig(a), sb = sig(b);
      const flips = sa.filter(s => !sb.includes(s)).length + Math.abs(a.deductibles.length - b.deductibles.length);
      return { f, i, flips, outcome: a.outcome !== b.outcome };
    }).filter(r => r.flips || r.outcome)
      .sort((p, q) => (q.outcome - p.outcome) || (q.flips - p.flips) || (p.i - q.i));
    out.missing = ranked.slice(0, 3).map(r => ({ id: r.f, name: FACT[r.f].name, ask: FACT[r.f].ask }));
    return out;
  }

  // ---------- facts a question states ----------
  // a factor the router found is true, false when a negation directly precedes the synonym it matched ("ไม่ได้เมา")
  const NEG = ['ไม่ได้เป็น', 'ไม่ได้มี', 'ไม่ได้', 'ไม่มี', 'ไม่ใช่', 'ไม่เคย', 'มิได้', 'มิใช่', 'ไม่'];
  const CAN_BUY = /^(?:เพิ่ม)?(?:ได้|ดี|คุ้ม|เท่าไ|กี่บาท|ราคา|ไหม|มั้ย|ยังไง|ที่ไหน)/;
  function factsFrom(R, text) {
    const r = R && typeof R.route === 'function' ? R.route(text) : (R || {});
    const n = norm(text), out = {};
    // events that establish a fact ("ถอยชนเสา" -> no counterparty); a factor stated in words overrides them
    (r.events || []).forEach(e => FACTS.forEach(f => { if ((f.events || []).includes(e)) out[f.id] = true; }));
    (r.factors || []).forEach(id => {
      if (!FACT[id]) return;
      const node = (D.factors || []).find(f => f.id === id) || { syn: [] }, syn = node.syn.map(norm).filter(Boolean);
      const at = [], asked = [];
      // "ซื้อน้ำท่วมเพิ่มได้ไหม" asks whether it can be bought; it does not say the policy has it
      syn.forEach(s => { for (let i = n.indexOf(s); i >= 0; i = n.indexOf(s, i + 1)) (node.type === 'policy' && CAN_BUY.test(n.slice(i + s.length)) ? asked : at).push(i); });
      if (asked.length && !at.length) return;
      out[id] = !at.length || at.some(i => !NEG.some(w => n.slice(0, i).endsWith(w)));
    });
    // "กรมธรรม์ระบุชื่อผู้ขับขี่ แต่คนขับไม่ได้ระบุชื่อ": the named-driver words name the policy type, not who drove
    if (out.role_unnamed && out.role_named) { delete out.role_named; out.named_policy = true; }
    return out;
  }

  // ---------- Thai lines for the LLM context ----------
  // each side of a fact said outright (yes / no in ingest/knowledge/rules.py). A result given as a condition on a negative alone
  // ("จะไม่นำมาใช้ ถ้าไม่ใช่ความประมาท") was once turned round by Claude
  const stated = (id, x) => { const f = FACT[id] || { name: id }; return (x ? f.yes : f.no) || f.name + (x ? '' : ' (ไม่ใช่)'); };
  function say(w, neg) {
    if (typeof w === 'string') return stated(w, !neg);
    if (w.not) return say(w.not, !neg);
    return (w.all || w.any).map(x => say(x, neg)).join(!!w.all !== !!neg ? ' และ' : ' หรือ');
  }
  // splits on what evaluate() would ask back until the result is settled, in the order that needs the fewest cases (fault
  // first when it makes no difference). A question about cover is settled by the outcome; one about money by the amounts
  function branches(plan, cov, facts, depth, open) {
    const r = evaluate({ plan, cov, facts });
    if (!depth || (open && r.outcome !== 'depends')) return [{ when: [], r }];
    const ask = r.missing.filter(m => FACT[m.id].yes).sort((x, y) => y.id.startsWith('fault_') - x.id.startsWith('fault_'));
    const trees = ask.map(m => [true, false].flatMap(x => branches(plan, cov, { ...facts, [m.id]: x }, depth - 1, open)
      .map(b => ({ when: [stated(m.id, x), ...b.when], r: b.r }))));
    return trees.reduce((best, t) => !best || t.length < best.length ? t : best, null) || [{ when: [], r }];
  }
  function verdict(r) {
    const ids = type => r.applied.filter(id => rule(id).effect.type === type);
    if (r.outcome === 'not_covered' || r.outcome === 'excluded') return 'ไม่คุ้มครอง บริษัทไม่จ่าย' + (ids('exclude').length ? ' (เข้าข้อยกเว้น ' + ids('exclude').map(nameOf).join(', ') + ')' : '');
    if (r.outcome === 'depends') return 'ยังขึ้นกับเรื่องอื่น';
    const own = s => r.deductibles.filter(d => (d.status === 'unknown') === s).reduce((n, d) => n + d.amount, 0);
    return 'คุ้มครอง' + (r.recourse.some(x => x.status === 'applies') ? ' บริษัทจ่ายก่อนแล้วเรียกเงินคืนจากผู้เอาประกัน' : '')
      + (own(false) ? ' ผู้เอาประกันจ่ายส่วนแรกเอง ' + baht(own(false)) : '') + (own(true) ? ' อาจต้องจ่ายส่วนแรกเอง ' + baht(own(true)) : '');
  }
  function cases(res) {
    if (!res.missing.length) return [];
    const out = branches(res.plan, res.cov, res.given, 3, res.outcome === 'depends').filter(b => b.when.length);
    return out.map(b => 'ถ้า' + b.when.join(' และ') + ': ' + verdict(b.r));
  }
  const OUT = {
    not_covered: 'ไม่คุ้มครอง (ช่องนี้ไม่มีความคุ้มครอง)', excluded: 'ไม่คุ้มครองในกรณีนี้ (เข้าข้อยกเว้น)', covered: 'คุ้มครอง',
    covered_with_conditions: 'คุ้มครอง โดยมีเงื่อนไข', depends: 'ยังสรุปไม่ได้ ขึ้นกับข้อเท็จจริงที่ยังไม่รู้'
  };
  const nameOf = id => (D.details[id] || { name: id }).name;
  const cite = id => ((D.details[id] || {}).clauses || []).map(c => '[[' + c + ']]').join(' ');
  const baht = x => Number(x).toLocaleString('en-US') + ' บาท';
  function explain(res) {
    const p = D.plans.find(x => x.id === res.plan), c = D.coverages.find(x => x.id === res.cov);
    const lines = [(p ? p.name : res.plan) + ' เรื่อง' + (c ? c.name : res.cov) + ': ' + OUT[res.outcome]];
    if (res.outcome === 'not_covered') {
      const g = grantOf(res.plan, res.cov);
      g.details.filter(id => (D.details[id] || {}).kind === 'why').forEach(id => lines.push('เหตุผล: ' + nameOf(id) + ' ' + cite(id)));
      return lines;
    }
    res.applied.filter(id => rule(id).effect.type === 'extend').forEach(id => lines.push('แผนนี้เองไม่คุ้มครอง แต่กรมธรรม์มีส่วนที่ซื้อเพิ่ม จึงคุ้มครอง: ' + nameOf(id) + ' ' + cite(id)));
    res.applied.filter(id => rule(id).effect.type === 'exclude').forEach(id => lines.push('เข้าข้อยกเว้น: ' + nameOf(id) + ' ' + cite(id)));
    res.unknown.filter(u => u.type === 'exclude').forEach(u => lines.push('อาจเข้าข้อยกเว้น: ' + nameOf(u.id) + ' ' + cite(u.id)));
    const pay = ' (บริษัทจ่ายผู้เสียหายก่อน แล้วเรียกเงินคืนจากผู้เอาประกันภัย)';
    res.lifted.forEach(l => lines.push(l.status === 'yes'
      ? '"' + nameOf(l.id) + '" ไม่นำมาใช้ ตามข้อ: ' + nameOf(l.by) + (l.recourse ? pay : '') + ' ' + cite(l.by)
      : 'ถ้า' + say(rule(l.by).when) + ': ไม่นำ' + (rule(l.id).effect.type === 'exclude' ? 'ข้อยกเว้น' : '') + ' "' + nameOf(l.id) + '" มาใช้' + (l.recourse ? pay : '') + ' ' + cite(l.by)));
    res.deductibles.forEach(d => lines.push((d.status === 'unknown' ? 'อาจต้องจ่ายส่วนแรกเอง ' : 'ผู้เอาประกันจ่ายส่วนแรกเอง ') + baht(d.amount) +
      (d.times > 1 ? ' (' + d.times + ' ข้อ ข้อละ ' + baht(d.amount / d.times) + ')' : '') + ' [' + nameOf(d.id) + '] ' + cite(d.id)));
    res.cleared.forEach(d => lines.push('ไม่ต้องจ่ายส่วนแรก ' + baht(d.amount) + ' ตามข้อเท็จจริงที่ให้มา [' + nameOf(d.id) + '] ' + cite(d.id)));
    res.limits.forEach(d => lines.push((d.status === 'unknown' ? 'อาจจำกัดการจ่าย' : 'จำกัดการจ่าย') + (d.amount ? ' ' + baht(d.amount) : '') + ': ' + nameOf(d.id) + ' ' + cite(d.id)));
    const known = Object.entries(res.given || {}).map(([k, x]) => stated(k, x));
    if (known.length) lines.push('ข้อเท็จจริงที่ใช้: ' + known.join(', '));
    return lines;
  }

  return { factsFrom, evaluate, explain, cases, stated, resolve };
}
