# eval: tests and measurements

Every script here loads the page's own files from `public/js/` in Node, so it measures the code the browser runs. Only `eval_answer.mjs --run` calls Claude.

```bash
npm test                                   # every free check at once, about a second; exit 1 if one fails
node eval/run_all.mjs route rules          # only some of them

node eval/eval_route.mjs --strict          # E1 (= npm run eval); --ablate: context size and gold recall per retrieval step
node eval/eval_retrieval.mjs               # M1: Recall@k and MRR per search config, written to out/eval/eval_retrieval.md
node eval/eval_retrieval.mjs --context     # M1 end to end: gold clause in the context build() sends, with/without pruning
node eval/eval_retrieval.mjs --paraphrase  # M2: router labels on reworded questions, and node search (B1)
node eval/eval_reworded.mjs --strict       # the gold questions in other words; --list: where the router reads them differently
node eval/eval_rules.mjs --strict          # M3: rule evaluator on fact scenarios
node eval/eval_followup.mjs --strict       # follow-up questions: what carries over from earlier turns
node eval/eval_check.mjs --strict          # answer checker on real answers, and on copies broken on purpose
node eval/eval_next.mjs --strict           # suggested follow-up questions: which are shown and which are dropped
node eval/eval_places.mjs --strict         # outlines on the PDF pages: they fit the clause and belong to the current files
node eval/eval_answer.mjs --strict         # gold answers for whole-answer grading: the set and its grader
node eval/eval_answer.mjs --run --dry      # what the paid run would send, without calling Claude
node --env-file=.env eval/eval_answer.mjs --run   # PAID: Claude answers all 49, then grading, written to out/eval/eval_answer.md
node eval/lint_graph.mjs --strict          # semantic lint of the graph, written to out/reports/lint.md
```

## Files

The questions and expected results are in `cases/`. The scripts that read them:

| File | Purpose |
|---|---|
| `cases/questions.json`, `eval_route.mjs` | E1 eval set: runs the page's `route.js` and `context.js` (the exact context sent to Claude) on test questions and writes `out/eval/eval.md`; `--ablate` compares context size and gold-clause recall with each retrieval step on its own |
| `cases/retrieval.json`, `cases/paraphrase.json`, `eval_retrieval.mjs` | M1: Recall@k / MRR of text search per configuration (A1 headings, B2 expansion); `--context`: the same queries end to end through `build()`, with and without subgraph pruning, the next part of a split clause, and sending each text once; M2 (`--paraphrase`): router recall when the same question is asked in other words, and what node search (B1) adds |
| `cases/reworded.json`, `eval_reworded.mjs` | 88 rewordings of 44 gold questions, by an agent that saw only the questions: same plans, and the answering clause still sent. The vocabulary was corrected after reading its misses, so it is a regression test now |
| `cases/scenarios.json`, `eval_rules.mjs` | M3: facts and the outcome the rule evaluator should reach (`public/js/rules.js`), each case citing the clause that decides it |
| `cases/followup.json`, `eval_followup.mjs` | Short conversations, and the plan, coverage, topic and facts the last message should be answered with (`public/js/situation.js`). Written together with the code, so a regression test rather than a benchmark |
| `cases/check.json`, `eval_check.mjs` | Answers Claude wrote, with what a reader found wrong in them. The page's `check.js` should flag that and nothing else |
| `cases/answers.json`, `eval_answer.mjs` | 49 questions with a gold answer written from the policy text, the points an answer must contain and the clauses it must cite. The script checks that every gold answer passes its own grading, that broken copies do not, and lists where the gold and the page's rules disagree. Every gold carries its sources: `official` (order and PDF page), `refs` (other sources where the wording alone does not settle it) and `strength`. `--run` asks Claude for real with the message the page sends and keeps the raw answers in `out/answers/`; `--grade <file>` grades them again for free. Node and Chrome split Thai words slightly differently, so BM25 scores differ in the decimals and 3 of the 49 questions get one to four other low-ranked clauses than in the browser |
| `eval_next.mjs` | Suggested follow-up questions: reading the last line Claude writes, also while it is still arriving, and dropping repeats and questions the data cannot answer (`public/js/next.js`) |
| `eval_places.mjs` | Outlines on the PDF pages (`public/js/places.js`): inside the page, no overlaps, made from the current `data.js` and PDFs, and a list of cited clauses without one |
| `lint_graph.mjs` | E1: semantic checks of the graph that reference checks cannot catch (contradictions, wording drift, ambiguous synonyms) |
| `check_bm25.mjs` | Runs the page's BM25 (`public/js/search.js`) on the example questions, to check the "text search only" comparisons |
| `chat_replay.mjs` | Plays a conversation through the page's own code without a browser; shared by `eval_followup.mjs`, `eval_check.mjs`, `eval_next.mjs` and `eval_answer.mjs` |
| `semantic_search.mjs` | Experiment, not used by the app: does adding hits by meaning (bge-m3) bring more answering clauses to Claude, and does the model name the right event? Needs `models/Xenova/bge-m3/` and transformers.js, see the top of the file |
| `dense_ablation.mjs` | A2, the earlier experiment: which embedding model, and rank merging (RRF) against BM25 |
| `eval_server.mjs` | Starts `server.mjs` on a free port with a dummy key, a stand-in for the API and temporary logs, then sends hostile requests: foreign pages and host names, broken URLs, oversized and malformed bodies, log fields with markup, and paths that try to reach files other than the listed PDFs. Checks that they are refused, the server stays up, and the reports in `tools/` survive a damaged log |
| `run_all.mjs` | `npm test`: the free checks side by side, with the output of any that fail |

## Reports (`../tools/`)

| File | Purpose |
|---|---|
| `draft_gaps.mjs` | E2: asks Claude to draft nodes for uncited clauses, verifies every quote against the text, writes a review sheet; never edits the graph |
| `gap_report.mjs` | Lists policy clauses that no graph node cites yet |
| `check_report.mjs` | Summarises what the answer checker logged while the app was used |
| `feedback_report.mjs` | Summarises answer feedback and drafts eval cases from the answers marked unhelpful |
