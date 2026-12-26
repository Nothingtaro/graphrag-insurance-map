# GraphRAG Motor Insurance Coverage Map

An interactive knowledge graph and chat assistant for Thai motor insurance policy wordings.
You ask a question in everyday Thai, such as "My BYD Atto 3 has Type 1 cover and it caught fire. Am I covered?",
and the answer cites the policy clauses it relies on, while the graph shows the plan, coverage and conditions it went through.

![Node.js](https://img.shields.io/badge/Node.js-22.9%2B-339933?logo=nodedotjs&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![Claude API](https://img.shields.io/badge/LLM-Claude%20API-D97757)
![Cytoscape.js](https://img.shields.io/badge/graph-Cytoscape.js-F7A71B)

<p align="center">
  <img src="assets/graph-answer.png" alt="A question about an EV fire traced through the knowledge graph, with a cited answer" width="100%">
</p>

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [How it works](#how-it-works)
- [Project structure](#project-structure)
- [Data pipeline](#data-pipeline)
- [Evaluation](#evaluation)
- [Answer feedback](#answer-feedback)
- [Answer checks](#answer-checks)
- [Security](#security)
- [Limitations](#limitations)
- [License](#license)
- [Disclaimer](#disclaimer)

## Features

- A coverage matrix of 10 plans and 8 coverage topics. Clicking a cell shows its conditions and the clauses behind them.
- A knowledge graph drawn with Cytoscape.js. Each question highlights the route it took, from the vehicle and plan to the coverage, its conditions and the clause.
- A chat assistant (Claude) that answers from the graph and the policy text and cites a clause for every claim it makes.
- Retrieval that combines the hand-reviewed graph with BM25 search over 1,417 chunks of policy wording, endorsements, laws and regulator orders.
- A rule-based router that picks out the plan, coverage topic, event, vehicle model and question type, notes whether the car is an EV, and flags out-of-scope questions, all before any LLM call.
- 124 exclusions, deductibles, recourse and endorsement rules evaluated in code against the facts in the question. If a missing fact would change the outcome, the answer says what it depends on and the page asks for that fact with buttons.
- Follow-up questions. "What about Type 3?" keeps the car and the event from earlier in the chat, and each answer names what it carried over.
- Sources next to the answer. Hovering a citation previews the clause, and clicking it opens the full text beside the chat.
- The original PDF page next to the answer. Each source names its file and page, and one more click opens that page with the cited clause outlined, so the answer can be checked against the policy itself. If the answer used a row of a table, that row is marked too.
- Up to two suggested follow-up questions under each answer. Claude writes them for the question just asked, and the page drops any that repeat an earlier question or that the data cannot answer.
- Light and dark themes, or the one the system uses.
- Tests for question understanding, follow-ups, clause search, the context sent to Claude and the condition rules, run in Node on the browser's own code. See [Evaluation](#evaluation).
- The matrix, the graph and the preset example questions work offline. Only free-text chat needs an API key.
- In the chat: a model picker (Haiku, Sonnet or Opus), history stored in the browser, search with `Ctrl+K`, a new chat with `Ctrl+Shift+O`, pinning, renaming, editing and resending a question, drafts that survive a reload, an address for each chat, export with numbered sources, three text sizes, and a mobile layout.
- A thumbs up or down on every answer. The server logs each rating, and a script turns the negative ones into draft test cases.

<p align="center">
  <img src="assets/pdf-page.png" alt="An answer about an EV battery beside the original PDF page, with the cited clause outlined and the table row it used marked" width="100%">
</p>

<p align="center">
  <img src="assets/chat-outcome.png" alt="A drunk-driving question answered for the case described, with the cited clause open beside the chat" width="100%">
</p>

<p align="center">
  <img src="assets/coverage-matrix.png" alt="Coverage matrix: plans by coverage topic" width="100%">
</p>

## Quick start

You need Node.js 22.9 or newer, because `npm start` uses `--env-file-if-exists`. Check with `node --version`.
An [Anthropic API key](https://console.anthropic.com/) is optional. You only need it for free-text chat.

```bash
git clone https://github.com/Nothingtaro/graphrag-insurance-map.git
cd graphrag-insurance-map
npm install
```

Copy the template to `.env` and put your key in it. Skip this step to run without chat.

| macOS / Linux / Git Bash | Windows PowerShell | Windows cmd |
|---|---|---|
| `cp .env.example .env` | `Copy-Item .env.example .env` | `copy .env.example .env` |

```bash
npm start                 # open http://localhost:5273
```

The built graph (`public/js/data.js`) is in the repository, so you do not need Python to run the app.
Python is only for [rebuilding the data](#data-pipeline) from the PDFs.

### Troubleshooting

| Symptom | Fix |
|---|---|
| `node: bad option: --env-file-if-exists` | Your Node.js is older than 22.9. Upgrade it. |
| `EADDRINUSE` on start | Port 5273 is taken. Set another port in `.env`, for example `PORT=5280`. |
| `localhost` shows a different app | Another program, such as a Vite dev server, already holds the port on IPv6 `::1`. The server prints a warning about this when it starts. Open `http://127.0.0.1:5273` or change `PORT`. |
| Chat replies with an error | `ANTHROPIC_API_KEY` in `.env` is missing or wrong. Restart `npm start` after you fix it. |
| The app does not open from another device | This is intended. The server listens only on the loopback addresses `127.0.0.1` and `::1`, so nobody else on your network can use your API key through it. |
| The page is empty (error 403), or blank inside an editor's preview pane | The server answers only to `localhost`, `127.0.0.1` and `[::1]` with its own port, and does not let other pages embed it. Open the address in a normal browser tab. See [Security](#security). |
| `build_data.py` fails with "ไม่พบ" (not found) errors | A different PyMuPDF version is installed. Use a fresh virtual environment with the pinned versions in `ingest/requirements.txt`. |

## Configuration

Settings are environment variables, read from `.env`.

| Variable | Default | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Needed for chat. It stays on the server and is never sent to the browser. |
| `GRAPHRAG_MODEL` | `claude-haiku-5-5` | Default chat model, the cheapest of the three in the picker. The picker in the chat box can switch to Sonnet 5.5 or Opus 5.5 for harder questions, and the browser remembers the choice. |
| `GRAPHRAG_EFFORT` | `medium` | Reasoning effort |
| `PORT` | `5273` | Server port. The server binds to loopback only, `127.0.0.1` and `::1`. |
| `GRAPHRAG_FEEDBACK_LOG` | `feedback/feedback.jsonl` | File that answer ratings are appended to |
| `GRAPHRAG_CHECK_LOG` | `feedback/checks.jsonl` | File that the results of the [answer checks](#answer-checks) are appended to |

With Sonnet and Opus the server turns on server-side fallback (`fallbacks: "default"`), so if the model declines a request, the API retries it on another model within the same call. Haiku 5.5 does not support fallback. A request it declines stays declined, and the chat asks you to rephrase.

## How it works

1. `route.js` reads the question. It picks out plans, coverages, the vehicle and whether it is an EV, events, risk factors and the question type, and decides whether the question is in scope.
2. `situation.js` fills in a follow-up. A message such as "what about Type 3?" or "I was at fault" names only what changes, so the car, the plan, the event and the facts already stated in the chat are carried over. The answer names what it carried over, and a message such as "not Type 1, it's Type 2+" or "I wasn't drunk" puts it right.
3. `context.js` builds one JSON context for Claude. It has no DOM code, so the same file runs in the browser and in the evals. The context holds:
   - text hits from `search.js`, a BM25 index of the 1,417 chunks in which each chunk carries its clause heading and section. The query is expanded with the graph's synonyms, and a search over graph nodes finds events that the synonym lists miss. The top 5 hits come from the policy wordings of the plans in the question. Up to 3 hits from the documents that go with those plans (endorsements, laws, regulator orders) are added after them, so a short legal section that happens to share common words with the question cannot push the policy clauses out.
   - graph facts from `data.js`, following each plan to its coverages, their conditions and exclusions, and the clauses. Only the conditions the question points at are sent in full. The others are listed by name.
   - the next part of up to two long clauses that are cut into parts, since the part that answers is often the one after the part that was found.
   - the output of `rules.js`, which evaluates those conditions on the facts the question states and names any missing fact that would change the result.
   - a condition-by-condition comparison when the question compares two plans.
   - definitions of the terms that the sent clauses rely on.
   - evidence paths from plan to coverage, condition and clause, written out before Claude starts the answer.

   Each clause text is sent once. Where the same clause comes up again, only its id and name are repeated.
4. `app.js` sends the question and the context to Claude in a single call, through `claude-local.js` and `server.mjs`, and streams the reply. When nothing in the question links to the graph, Claude gets a set of tools instead and calls them in a loop.
5. The page shows the answer with its citations and highlights the route on the graph. The status above the answer is the outcome from `rules.js` when the question states facts, and the plan's general status otherwise. A fact the rules still need is asked with buttons. A citation that was not in the context is marked as unverified instead of being dropped.
6. `check.js` compares the finished answer with its evidence and with `rules.js`. The result is only logged. See [Answer checks](#answer-checks).

Retrieval runs in the page, and the app replays each step on the graph. The tool loop runs in the browser too, because every tool call also moves the graph on screen. `server.mjs` only streams requests to the Claude API, which keeps the key off the browser. The tools are:

| Tool | Purpose |
|---|---|
| `search_chunks`, `search_terms` | Full-text search over clauses and defined terms |
| `get_coverage` | Coverage status and conditions for one plan and one coverage topic |
| `get_plan_overview` | Everything one plan covers |
| `compare_plans` | Several plans side by side |
| `get_clause` | The exact text of a cited clause |
| `get_policy_terms` | General policy terms such as the no-claim discount, cancellation and refunds, vehicle transfer and claim notice, plus the premium tariff's rating factors and other discounts |
| `diff_plans` | What differs between two plans, coverage by coverage, by condition template |

## Project structure

```
server.mjs                   Node server: serves public/, proxies POST /api/messages, logs POST /api/feedback and /api/checks
public/
  index.html                 Page markup
  css/                       App styles and font declarations
  fonts/                     IBM Plex Sans Thai and Sarabun web fonts, with their licenses
  vendor/                    Cytoscape.js 3.35.0 and PDF.js 6.5.438 (pdfjs/), unmodified
  js/data.js                 Graph and policy clauses, generated by ingest/build_data.py (do not edit)
  js/places.js               Where each clause sits on its PDF page, generated by ingest/places.py (do not edit)
  js/app.js                  App: graph rendering, chat, and what each tool call shows on screen
  js/route.js                Question router (no DOM, testable in Node)
  js/search.js               BM25 over clause chunks and graph nodes (no DOM)
  js/context.js              Retrieval: the graph tools as pure functions, and the context for one question (no DOM)
  js/rules.js                Evaluates conditions on the facts a question states (no DOM)
  js/situation.js            What a chat has established so far, for follow-up questions (no DOM)
  js/prompt.js               The message sent to Claude: rules, retrieved data, how to write the answer (no DOM)
  js/check.js                Checks a finished answer against its evidence and the rules (no DOM)
  js/next.js                 Chooses which suggested follow-up questions to show (no DOM)
  js/pdfview.js              The PDF page beside the answer, with the cited clause outlined
  js/theme.js                Light, dark or system theme
  js/first.js                Sets the theme and layout before the page is drawn
  js/claude-local.js         Browser client for server.mjs
doc/                         Source policy wordings, OIC forms cut from registrar orders (oic/), laws and regulations (law/)
ingest/                      Turns the PDFs into data.js, with its unit tests (see ingest/README.md)
  knowledge/                 The hand-written part: graph, rules, vehicle list, review of interpretations
eval/                        Tests and measurements (see eval/README.md)
  cases/                     Their questions and expected results
tools/                       Reports on feedback, answer checks and clauses the graph does not cite yet
out/                         Everything the scripts generate (not committed)
assets/                      Screenshots used in this README
```

## Data pipeline

A Python pipeline in [`ingest/`](ingest/README.md) builds the graph from the PDFs in `doc/`. The OIC forms are cut from the official registrar-order PDFs by `ingest/split_sources.py`, which checks each order's sha256 first:

1. Extract: read the PDFs with PyMuPDF, repair broken Thai glyphs (duplicated tone marks, stray glyphs, zero-width spacing), recover tables and measure text quality. For the 2025 edition, the share of words found in a Thai dictionary rises from about 76% to 99.6%.
2. Structure: split the pages into sections, clauses and chunks.
3. Build: merge them with the hand-reviewed coverage graph (`ingest/knowledge/graph.py`, `ingest/knowledge/graph_ext.py`), check every reference and write `public/js/data.js`.

You need Python 3.11 or newer. Use a virtual environment with the pinned versions, because another PyMuPDF version extracts the text differently and the build checks then fail.

```bash
python -m venv .venv
source .venv/bin/activate                          # Windows: .venv\Scripts\activate
pip install -r ingest/requirements.txt             # pymupdf, pythainlp, numpy (pinned)

python -I ingest/extract.py                        # writes out/build/pages/*.json
python -I ingest/build_data.py                     # writes public/js/data.js
python -I ingest/places.py                         # writes public/js/places.js, the outlines on the PDF pages
python -I -m unittest discover -s ingest/tests -v  # unit tests
npm test                                           # every free check at once
```

With the pinned versions, a rebuild reproduces the committed `data.js` byte for byte. `out/` is generated and not committed.

The current dataset has 23 documents and 1,417 chunks. It covers 10 plans (Type 1, 2+, 3+, 2, 3, 4, EV Types 1 to 3, and Compulsory Motor Insurance) across 8 coverage topics, with 376 condition, exclusion, deductible, entitlement and note details, 29 deadlines and duties, and 12 general policy terms. Two of those terms come from the 46/2567 premium tariff rather than a policy wording: what the premium is worked out from, and which other discounts the tariff allows.
Types 1, 2, 3, 2+, 3+ and the EV types are an insurer's published copies of the 1 January 2025 wordings. Type 4 and Compulsory Motor Insurance are the official OIC forms attached to registrar order 46/2567, which applies to every car from 1 January 2026. Two more documents from the same order are searched but have no column in the matrix: Type 4 sold together with Compulsory Motor Insurance, and endorsements ร.ย.04 to ร.ย.31, which include flood, natural disaster, hazardous goods and alcohol-free cover.
Twelve legal documents are searched alongside the policies: the Motor Vehicle Accident Victims Protection Act, the ministerial regulations on initial damages and on alcohol testing, registrar orders 51/2568 (new CMI limits and a 20 million baht TPBI floor) and 17/2569 (CMI policy period), the general rules of the 46/2567 tariff, the OIC notice on claim-payment deadlines (2023), the OIC arbitration guide and Q&A, and the insurance title and section 448 of the Civil and Commercial Code.

## Evaluation

The tests cover the steps that decide what Claude gets to see: how the question is understood, which clauses the search finds, what ends up in the context, and how the policy conditions are evaluated. None of them calls Claude, so they do not grade the final answer.

For that, a separate paid script (`eval/eval_answer.mjs --run`) has Claude answer 49 questions that have a gold answer. In five runs with Haiku 5.5 on 25 and 26 December 2026, the main conclusion was right in 48, 48, 48, 49 and 49 of the 49 answers. The last run used the current prompt, which asks for everyday words and suggests follow-up questions. An AI assistant read them against the gold answers, not a claims expert. The app was corrected on these same questions between the runs, so this shows that the known mistakes are fixed, not how often a new question is answered correctly. Real use is tracked through [answer feedback](#answer-feedback).

Each test loads the page's own `route.js`, `search.js`, `rules.js` and `context.js` in Node, so it runs the same code as the browser. The expected results were written by hand from the graph and the policy wording, not taken from search output.

| What is tested | Test data | A case passes when | Result |
|---|---|---|---|
| Question understanding | 115 hand-written questions | The router finds every expected label: plans, coverage topics, flags such as EV, question type, and whether the question is out of scope or off topic. For the 29 questions that have a gold clause, that clause must also be among the clauses sent to Claude. | 115/115 |
| Understanding of reworded questions | 84 rewordings of those questions. Half were used to choose synonyms and half were held out. | Every expected plan, coverage, event and risk factor is found | 57/84, up from 46 before the synonym additions and node search |
| Gold questions in other words | 88 rewordings of 44 gold questions, written by a separate agent that did not see the project | The router finds the same plans, and the answering clause reaches Claude with its text (86 have one) | Plans 88/88, up from 63. Clause 85/86, up from 74 |
| Clause search | 146 questions in everyday language, each labelled with the clause that answers it. 125 are answered by a plan's own wording and 21 by an endorsement or a law. | Recall@5 counts the questions whose answering clause is in the top 5 results. MRR@10 averages 1/rank of the first answering clause in the top 10. For the 21, the answer counts as found when it is among the up to 8 hits the search returns. | Plan wording: Recall@5 78%, MRR@10 0.58 (plain BM25: 66%, 0.45). Endorsements and laws: 12/21 |
| Context sent to Claude | The same 146 questions | The full text of the answering clause is in the final context, after pruning | 134/146 (plan wording 120/125, endorsements and laws 14/21) |
| Condition rules | 72 scenarios, each a plan, a coverage and a set of facts | The rule evaluator returns the expected outcome (covered, covered with conditions, not covered, excluded or depends) and, where the scenario gives them, the expected deductible and follow-up question. For the 21 scenarios written as a question, the facts read from the question must match as well. | 72/72 |
| Follow-up questions | 44 short conversations, written together with the code | The last message is answered with the expected plan, coverage, topic and facts, or starts no new search | 44/44 |
| Answer checks | 26 answers (25 of them written by Claude), labelled by reading them against the policies, and 166 copies of the good ones with one thing broken on purpose | The checker flags what is wrong and stays quiet on the rest | Real answers: 5 of 5 faulty ones flagged, 0 false alarms. Broken copies: 157/166 |
| Graph consistency | The whole graph | The lint finds no place where the graph contradicts the policy text, such as a "not covered" cell that still carries a deductible | 0 errors |

What changed the results (each script writes its full tables and ablations to `out/`):

- Expanding the query with the graph's synonyms gave the largest single gain in clause search, 9 to 11 points of Recall@5. Adding the clause heading and section to the index added 6 points of Recall@1.
- Pruning the subgraph makes the context 22% smaller on the clause-search questions and 28% smaller on the question-understanding set. The answering clause's text drops out for 2 of the 146 clause-search questions.
- When the synonym lists find no event, the node search fallback added 7 correct links and no wrong ones on the reworded questions. Six of the seven were held-out rewordings, where the added synonyms had not helped at all.
- Ranking laws and endorsements together with the policy wording cut plan-wording Recall@1 from 46% to 30%, because short legal sections share common words with almost any question. Down-weighting them did not help. Putting their hits after the plan's top 5, at most 3 of them, kept the plan-wording figures where they were and still brought the answering law or endorsement into the context for 14 of 21 questions. Five deadline nodes that cite the law (time limits for suing, claim payment, initial damages, the CMI policy period) brought two more of those answers into the context.
- Reading a plan number written as a word ("ประเภทหนึ่ง" for Type 1) brought the answering clause to Claude for 7 more of the 86 reworded questions, and 70 added everyday words for 4 more.
- Search by meaning (the bge-m3 model) was tested twice and left out. Merged with the word search, it raised Recall@5 by 8 points, but on 17 gold-clause questions of the understanding set it fell from 100% to 82%. Added after the word search's own hits, it brings the answering clause to Claude for at most 2 more of 304 questions. When the router finds no event, the model often confuses "we hit them" with "they hit us". It would also need a 570 MB model and about 1 GB of memory on the server.

Three caveats. The clause-search questions were written by someone who had seen the synonym lists, so the expansion gain may be optimistic. The everyday words were added after reading what the 88 reworded questions missed, so that result shows the known cases are fixed, not how new wording does: on the 84 older rewordings, the same words changed nothing. The pruning threshold and the limit of 3 hits from laws and endorsements were also tuned on those same questions.

```bash
npm test                                    # every check below that needs no API call, at once
node eval/eval_route.mjs --strict           # question understanding, fails on regression (--ablate: context size per retrieval step)
node eval/eval_retrieval.mjs                # clause search per search config (--context: context sent to Claude, --paraphrase: reworded questions)
node eval/eval_reworded.mjs --strict        # gold questions in other words
node eval/eval_rules.mjs --strict           # condition rules
node eval/lint_graph.mjs --strict           # graph consistency
node eval/eval_followup.mjs --strict        # follow-up questions
node eval/eval_check.mjs --strict           # answer checks
node eval/eval_next.mjs --strict            # suggested follow-up questions
node eval/eval_places.mjs --strict          # outlines on the PDF pages: they fit the clause and belong to the current files
node eval/eval_server.mjs                   # hostile requests to the server (dummy key, no call to Claude)
```

## Answer feedback

Every answer has a thumbs up and a thumbs down button, and a thumbs down can include a reason and a comment. The server appends one JSON line per rating to `feedback/feedback.jsonl`, with the question, the answer, the cited clauses, the router output and the data version. It does not record who the user is. A rating that fails to send waits in the browser and is sent again later.

```bash
node tools/feedback_report.mjs             # writes a summary to out/reports/feedback.md
node tools/feedback_report.mjs --to-eval   # turns thumbs-down answers into draft eval cases in eval/cases/candidates.json
```

## Answer checks

After Claude finishes, `check.js` looks for things that plain code can compare. It makes no model call and takes about a millisecond.

- A citation that was not in the evidence, that has only a heading, or that comes from another plan's policy (the general Type 1 wording cited for an electric car).
- A number that is not in the evidence, or not in the clauses the answer cites.
- "Covered" where the rules say it is not, the reverse, or a firm answer where the result still depends on a fact nobody stated.
- A deductible that the rules do not give for the case described.
- The driver's fault turned round: an answer that says the car is covered if the driver was careless, where the rules say the opposite.
- A number without its unit ("within 12 of the accident").
- The 7 days for paying the company back, told as the company's deadline instead of the insured's.

It cannot judge the reasoning, or notice a number swapped for another one from the same clause, such as two rows of the battery table. The 26 test answers were read while the checks were being written, so 0 false alarms is not an independent measurement.

Nothing is shown in the chat yet. The server appends the findings to `feedback/checks.jsonl` without the question or the answer, and the report links back to the chat in your browser.

```bash
node tools/check_report.mjs                # writes a summary to out/reports/checks.md
```

## Security

The app is meant for one person on their own computer.

- The server listens on loopback only. It refuses requests that do not name it as the host, and POST requests that come from another web page or are not JSON. Without this, any page open in the same browser could spend your API key.
- The page runs only its own scripts and connects only to its own server (Content-Security-Policy). Chats restored from the browser's storage are rebuilt from a short list of allowed tags.
- From `doc/`, the server gives out only the PDFs listed in `ingest/sources.json`, by exact name. No other file outside `public/` can be read through it.
- Logged ratings and checks keep fixed fields and lengths, and a log stops growing at 50 MB. Ratings contain the question and the answer, so treat `feedback/` as private. It is not committed.
- `.env` holds your key in plain text and is not committed. On a shared Windows computer, a folder outside your user profile is often readable by every account. To keep the file to yourself, run this in PowerShell: `icacls .env /inheritance:r /grant:r "${env:USERNAME}:F"`.

There is no login, rate limit or spending limit. Do not put the server on a network or the internet, or behind a proxy, without adding them. Set a monthly spending limit for the key in the Anthropic Console as well.

## Limitations

- Types 1, 2, 3, 2+, 3+ and the EV types are an insurer's copies, not the OIC forms. A diff against orders 46/2567 and 47/2566 found Type 3 identical in substance and a few small differences in the others. The EV transfer clause is newer than 47/2566, probably from order 45/2567, which is not in the data.
- Whether the 1,000 baht deductible applies after hitting a pole, a wall or an animal is not settled by the wording. The app says it is owed only when the driver cannot say what was hit, where and when, as most published explanations do, and adds that insurers may differ. The interpretation manual would settle it.
- Order 16/2569, the TGIA interpretation manual and the inter-insurer agreements are not in the data, because their only copies are on sites this project does not fetch from. The Civil Code copy is the 2009 consolidated edition.
- Two legal documents were scans or had no usable text layer and were turned into text by OCR or glyph decoding and then checked by hand: the 2023 claims notice and the 2024 alcohol-testing regulation. Quote them with care.
- Questions about endorsements and laws are answered less reliably than questions about the policy wording (14 of 21 against 120 of 125 in the context test), because everyday words often differ from the legal wording and most of these clauses have no graph node yet.
- Other kinds of insurance, premium prices and the choice of insurer are out of scope. These questions get a standard reply, because the data has none of that.
- The data has the rules of the 46/2567 premium tariff but none of its tables in baht. It can say what the premium depends on (use, size, the driver's level from 1 to 5, car group, car age, sum insured), which discounts the tariff allows and by how much, the rate caps for flood, natural disaster and dealer repair cover, and that the premium may not be paid in instalments. A question that asks for a price as well gets the rule and a note that the price is not in the data. The tariff covers Types 1 to 5 only. The EV tariff is not in the data.
- The Type 4 form gives a no-claim discount of up to 50% (four steps) whatever the car is used for. The tariff gives up to 40% (three steps) to a car in personal use and 50% only to other uses. The Type 4 answer quotes both and says to check with the insurer which applies.
- Questions about phone numbers, hotlines or claim status get a fixed reply with three numbers: the OIC hotline 1186, the Road Accident Victims Protection Company on 1791, and Viriyah on 1557. Each was checked on 6 December 2026 against the organisation's own publication: two OIC consumer publications, the CMI policy wording issued by the Road Accident Victims Protection Company, and Viriyah's claim and contact pages. Numbers change, so check them again before giving them to a customer. The data has nothing on each insurer's apps, online claims or claim tracking. The policy wording does say an accident may be reported through an app, so that question gets a normal answer.
- Questions unrelated to insurance or cars do not touch the graph. Follow-ups such as "explain more" are answered from the conversation so far.
- Sums insured and deductibles that the wording leaves to the policy schedule differ from policy to policy and are not in the data.
- 41 readings in the graph are interpretations rather than literal wording, for example flood cover under Type 1. 32 of them are provisionally accepted ([`ingest/knowledge/interp_review.py`](ingest/knowledge/interp_review.py)) and still need confirmation from a claims team.

## License

Copyright (c) 2026 Chanon A. All rights reserved, except as granted by the license.

The source code is available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, study, change and share it for noncommercial purposes only, such as personal study, research, hobby projects, and use by schools, charities and public institutions.

**Commercial use of any kind requires prior written permission from the copyright holder.** This includes using the code in a product or service, in a business's own operations, or for client work. To ask for a commercial license, contact the owner through [GitHub](https://github.com/Nothingtaro).

Some files in this repository are not covered by the license:

- The policy wordings in `doc/`, and the policy text taken from them in `public/js/data.js`, belong to their publishers.
- Cytoscape.js in `public/vendor/` is under the MIT license (The Cytoscape Consortium), and its license header is kept in the file. PDF.js in `public/vendor/pdfjs/` is under the Apache License 2.0 (Mozilla Foundation), with the [license text](public/vendor/pdfjs/LICENSE) beside it. The IBM Plex Sans Thai and Sarabun web fonts in `public/fonts/` are under the SIL Open Font License 1.1 (copyright IBM Corp. and The Sarabun Project Authors), with the license texts in [`public/fonts/`](public/fonts/).

## Disclaimer

This is an independent research project. It is not insurance or legal advice, and it is not affiliated with any insurer.
Check the wording and schedule of your own policy. The policy documents in `doc/` belong to their publishers.
