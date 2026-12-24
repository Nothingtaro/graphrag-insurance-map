// Follow-up questions: runs the page's own route.js, situation.js and context.js over short conversations and checks what
// the last message is answered with (plan, coverage, topic, stated facts). No LLM call.
//   node ingest/eval_followup.mjs [--strict]     cases: ingest/eval/followup.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), js = path.join(here, '..', 'public', 'js');
const read = f => fs.readFileSync(path.join(js, f), 'utf8');
const load = (f, name) => new Function(read(f) + ';return ' + name)();
const D = load('data.js', 'DATA');
const RT = load('route.js', 'makeRouter')(D), RL = load('rules.js', 'makeRules')(D);
const CX = load('context.js', 'makeContext')(D, { router: RT, search: load('search.js', 'makeSearch')(D), rules: RL });
const ST = load('situation.js', 'makeSituation')(D, RL);

// the same steps as ask() in app.js
export function play(turns) {
  let S = ST.empty(), last = null;
  turns.forEach((t, i) => {
    const text = typeof t === 'string' ? t : t.text, R = RT.route(text);
    if (R.oos && !R.oos.partial) { last = { retrieve: false }; return; }
    if (R.offtopic && !t.facts && !ST.asksAboutCase(S, R, text)) { last = { retrieve: false }; return; }
    const m = ST.merge(S, R, text, { facts: t.facts });
    S = m.next;
    if (i < turns.length - 1) return;
    const outcomes = {};
    const b = CX.build(text, { outcome: (p, c, r) => { outcomes[p + '|' + c] = r.outcome; } }, { carry: m });
    last = { retrieve: true, m, b, outcomes };
  });
  return last;
}

const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const cases = JSON.parse(fs.readFileSync(path.join(here, 'eval', 'followup.json'), 'utf8'));
let bad = 0;
for (const c of cases) {
  const r = play(c.turns), err = [];
  if (c.retrieve === false) { if (r.retrieve) err.push('searched again, plans ' + r.m.R.plans); }
  else if (!r.retrieve) err.push('no search');
  else {
    const { R, facts } = r.m;
    ['plans', 'covs', 'topics'].forEach(k => { if (c[k] && !same(c[k], R[k])) err.push(`${k} ${JSON.stringify(R[k])}, expected ${JSON.stringify(c[k])}`); });
    Object.entries(c.facts || {}).forEach(([k, v]) => { if (facts[k] !== v) err.push(`fact ${k} = ${facts[k]}, expected ${v}`); });
    (c.not_facts || []).forEach(k => { if (facts[k] === true) err.push('fact ' + k + ' should be gone'); });
    if (c.exact_facts && !same(Object.keys(facts), Object.keys(c.facts || {}))) err.push('facts ' + JSON.stringify(facts));
    Object.entries(c.outcome || {}).forEach(([k, v]) => { if (r.outcomes[k] !== v) err.push(`outcome ${k} = ${r.outcomes[k]}, expected ${v}`); });
    if (c.flag && !R.flags.includes(c.flag)) err.push('flags ' + R.flags);
    if (c.clause && !JSON.stringify(r.b.ctx).includes('"' + c.clause + '"')) err.push('clause ' + c.clause + ' not in the context');
  }
  if (err.length) { bad++; console.log('FAIL', c.id, c.turns.map(t => t.text || t).join(' | '), '\n     ' + err.join('\n     ')); }
}
console.log(`follow-ups: ${cases.length - bad}/${cases.length} correct`);
if (bad && process.argv.includes('--strict')) process.exit(1);
