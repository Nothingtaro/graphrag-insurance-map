// Runs every free check at once and says which ones fail. No LLM call.
//   npm test                       = node eval/run_all.mjs
//   node eval/run_all.mjs route rules     only these
// The Python parts are skipped, and said to be, when Python is not installed (the app itself does not need it).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)), node = process.execPath;
const js = (f, ...a) => [node, ['eval/' + f + '.mjs', ...a]], py = (...a) => ['python', a];
const CHECKS = {
  route: ['question understanding', js('eval_route', '--strict')],
  reworded: ['the gold questions in other words', js('eval_reworded', '--strict')],
  followup: ['follow-up questions', js('eval_followup', '--strict')],
  next: ['follow-up suggestions under an answer', js('eval_next', '--strict')],
  rules: ['condition rules', js('eval_rules', '--strict')],
  check: ['answer checker', js('eval_check', '--strict')],
  answer: ['gold answers and their grader', js('eval_answer', '--strict')],
  bm25: ['text search on the example questions', js('check_bm25', '--verify')],
  places: ['clause outlines on the PDF pages', js('eval_places', '--strict')],
  server: ['hostile requests to the server, and its logs', js('eval_server', '--strict')],
  lint: ['graph consistency', js('lint_graph', '--strict')],
  units: ['pipeline unit tests', py('-I', '-m', 'unittest', 'discover', '-s', 'ingest/tests')],
  build: ['graph references against the policy text', py('-I', 'ingest/build_data.py', '--check')]
};
const run = ([cmd, args]) => new Promise(done => {
  let out = '';
  const p = spawn(cmd, args, { cwd: root, env: { ...process.env, PYTHONUTF8: '1' } });
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('error', e => done({ code: null, out: e.message }));
  p.on('close', code => done({ code, out }));
});

const only = process.argv.slice(2), names = Object.keys(CHECKS).filter(n => !only.length || only.includes(n));
const unknown = only.filter(n => !CHECKS[n]);
if (unknown.length) { console.error(`unknown check ${unknown} (have ${Object.keys(CHECKS).join(', ')})`); process.exit(2); }
const results = await Promise.all(names.map(async n => ({ n, ...await run(CHECKS[n][1]) })));
// the pages the build reads are generated from the PDFs, so a fresh clone does not have them
const skipped = r => (r.code === null && CHECKS[r.n][1][0] === 'python') || (r.n === 'build' && /extract\.py/.test(r.out) && /ไม่พบ/.test(r.out));
let failed = 0;
results.forEach(r => {
  const skip = r.code !== 0 && skipped(r), ok = r.code === 0;
  if (!ok && !skip) failed++;
  console.log(`${ok ? 'pass' : skip ? 'skip' : 'FAIL'}  ${r.n.padEnd(9)} ${CHECKS[r.n][0]}${skip ? ' (needs Python, or ingest/extract.py run first)' : ''}`);
  if (!ok && !skip) console.log(r.out.trim().split('\n').slice(-15).map(l => '      ' + l).join('\n'));
});
console.log(failed ? `\n${failed} of ${results.length} failed` : '\nall checks passed');
process.exitCode = failed ? 1 : 0;
