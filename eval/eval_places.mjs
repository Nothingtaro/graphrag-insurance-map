// The outlines the PDF reader draws (public/js/places.js, made by ingest/places.py): do they belong to this data.js and these
// PDFs, and can every one of them be drawn on its page. No LLM call.
//   node eval/eval_places.mjs [--strict]
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const load = (f, name) => new Function(fs.readFileSync(path.join(root, 'public/js', f), 'utf8') + ';return ' + name)();
const D = load('data.js', 'DATA'), PL = load('places.js', 'PLACES'), SRC = JSON.parse(fs.readFileSync(path.join(root, 'ingest/sources.json'), 'utf8'));
const sha = x => createHash('sha256').update(x).digest('hex').slice(0, 16);
const errs = [], again = 'run python -I ingest/places.py';

if (PL.from !== sha(Object.entries(D.clauses).map(([k, c]) => `${k}\t${c.page}\t${c.text}`).join('\n'))) errs.push('places.js was made from another data.js: ' + again);
SRC.documents.forEach(d => {
  const p = PL.docs[d.key];
  if (!p) errs.push(`no pages for ${d.key}: ${again}`);
  else if (p.url !== d.file) errs.push(`${d.key} opens ${p.url}, sources.json says ${d.file}`);
  else if (p.sha !== sha(fs.readFileSync(path.join(root, SRC.source_dir, d.file)))) errs.push(`${d.file} has changed: ${again}`);
});
let boxes = 0;
for (const [k, c] of Object.entries(PL.clauses)) {
  const clause = D.clauses[k], d = clause && PL.docs[clause.doc];
  if (!d) { errs.push(k + ' is not a clause'); continue; }
  const pages = String(clause.page).match(/\d+/g).map(Number), first = pages[0], last = pages[pages.length - 1];
  [...c.b.map(b => ['outline', b]), ...(c.r || []).map(r => ['table row', r])].forEach(([what, [n, x0, y0, x1, y1]]) => {
    if (what === 'outline') boxes++;
    if (!(n >= first && n <= last && n <= d.n)) errs.push(`${k}: ${what} on page ${n}, the clause is on ${clause.page}`);
    if (!(x0 >= 0 && y0 >= 0 && x1 <= d.w && y1 <= d.h && x1 - x0 > 4 && y1 - y0 > 4)) errs.push(`${k}: ${what} outside its page ${[x0, y0, x1, y1]}`);
  });
  // two outlines of one clause on a page do not lie over each other
  c.b.forEach((b, i) => c.b.slice(i + 1).forEach(o => { if (o[0] === b[0] && o[2] < b[4] - 1 && o[4] > b[2] + 1) errs.push(`${k}: two outlines overlap on page ${b[0]}`); }));
}
// the reader opens these on the right page and says that it cannot point at the text
const none = Object.keys(D.clauses).filter(k => !PL.clauses[k]);
if (none.length > 0.02 * Object.keys(D.clauses).length) errs.push(`${none.length} clauses without an outline`);
const usedWithout = none.filter(k => Object.values(D.details).some(d => d.clauses.includes(k)));
if (usedWithout.length) console.log('cited by the graph and without an outline: ' + usedWithout.join(', '));

errs.slice(0, 20).forEach(e => console.log('FAIL ' + e));
console.log(`outlines: ${boxes} on ${Object.keys(PL.clauses).length} of ${Object.keys(D.clauses).length} clauses, ${errs.length} problems`);
if (errs.length && process.argv.includes('--strict')) process.exitCode = 1;
