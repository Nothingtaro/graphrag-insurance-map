// Plays a conversation through the page's own code, without a browser and without calling Claude: which plan, coverage and
// facts each message is answered with, and the evidence Claude would get. Used by eval_followup.mjs and eval_check.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const js = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js');
const load = (f, name) => new Function(fs.readFileSync(path.join(js, f), 'utf8') + ';return ' + name)();
export const D = load('data.js', 'DATA');
export const RT = load('route.js', 'makeRouter')(D), RL = load('rules.js', 'makeRules')(D), ST = load('situation.js', 'makeSituation')(D, RL);
export const CX = load('context.js', 'makeContext')(D, { router: RT, search: load('search.js', 'makeSearch')(D), rules: RL });
export const CK = load('check.js', 'makeChecker')(D, RL);

// the same steps as ask() in app.js. turns: strings, or { text, facts } for an answer given by button.
// Returns one entry per turn: { retrieve, plans, covs, facts (what it is about), m (merged question), b (built context), outcomes, prior (clauses of the last 4 turns) }
export function play(turns) {
  let S = ST.empty();
  const out = [];
  turns.forEach(t => {
    const text = typeof t === 'string' ? t : t.text, R = RT.route(text);
    const prior = new Set(out.slice(-4).flatMap(x => x.b ? x.b.allowed : [...x.prior]));
    if ((R.oos && !R.oos.partial) || (R.offtopic && !t.facts && !ST.asksAboutCase(S, R, text))) { out.push({ text, retrieve: false, prior, plans: S.plans, covs: S.covs, facts: S.facts }); return; }
    const m = ST.merge(S, R, text, { facts: t.facts }), outcomes = {};
    S = m.next;
    const b = CX.build(text, { outcome: (p, c, r) => { outcomes[p + '|' + c] = r.outcome; } }, { carry: m });
    out.push({ text, retrieve: true, plans: m.R.plans, covs: m.R.covs, facts: m.facts, m, b, outcomes, prior });
  });
  return out;
}
