// The gold questions asked in other words (eval/cases/reworded.json): does the page still see the same plans, and does the
// clause that answers still reach Claude with its text? Free, no Claude call.
//   node eval/eval_reworded.mjs [--strict] [--list]
// --strict exits 1 when a question names other plans than its source, or more than ALLOWED questions miss their clause.
// --list also shows where coverages, events and factors differ from the source question (not a failure: a rewording can say
// more or less than the original).
import { readFileSync } from 'node:fs';
import { D, RT, CX } from './chat_replay.mjs';

const ALLOWED = 1;   // total-1-a: "รถพังทั้งคัน" asked without the policy's word for it (เสียหายสิ้นเชิง)
const read = f => JSON.parse(readFileSync(new URL('cases/' + f, import.meta.url), 'utf8'));
const GOLD = new Map(read('answers.json').map(x => [x.id, x])), items = read('reworded.json').items;
const unknown = items.filter(x => !GOLD.has(x.source));
if (unknown.length) { console.error('no such question in answers.json: ' + unknown.map(x => x.id).join(', ')); process.exit(2); }

const same = (k, id) => k === id || k.startsWith(id + '_p');
export function textsIn(o, out = new Set()) {
  if (Array.isArray(o)) o.forEach(x => textsIn(x, out));
  else if (o && typeof o === 'object') { if (o.clause_id && o.text) out.add(o.clause_id); Object.values(o).forEach(x => textsIn(x, out)); }
  return out;
}
const diff = (a, b) => [...a.filter(x => !b.includes(x)).map(x => '-' + x), ...b.filter(x => !a.includes(x)).map(x => '+' + x)];
const plans = [], missed = [], notes = [];
let cited = 0;
items.forEach(x => {
  const g = GOLD.get(x.source), a = RT.route(g.turns[0].q), b = RT.route(x.q), p = diff(a.plans, b.plans);
  if (p.length) plans.push(`${x.id}: ${p.join(' ')} · ${x.q}`);
  const other = [...diff(a.covs, b.covs), ...diff([...a.events, ...a.factors], [...b.events, ...b.factors])];
  if (other.length) notes.push(`${x.id}: ${other.join(' ')}`);
  if (!(g.cite || []).length) return;
  cited++;
  const sent = [...textsIn(CX.build(x.q).ctx)];
  if (!g.cite.every(group => group.some(id => sent.some(k => same(k, id))))) missed.push(`${x.id}: ${g.cite.map(c => c.join('/')).join(' + ')} · ${x.q}`);
});
console.log(`reworded questions ${items.length}: same plans ${items.length - plans.length}/${items.length} · answering clause sent ${cited - missed.length}/${cited}`);
plans.forEach(x => console.log('  other plans  ' + x));
missed.forEach(x => console.log('  clause not sent  ' + x));
if (process.argv.includes('--list')) { console.log(`\ncoverages, events or factors differ from the source question: ${notes.length}`); notes.forEach(x => console.log('  ' + x)); }
if (process.argv.includes('--strict') && (plans.length || missed.length > ALLOWED)) process.exit(1);
