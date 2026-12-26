// Follow-up questions under the latest answer: at most two, worded by Claude for this conversation (prompt.js NEXT), and
// shown only when the page's own search finds something to answer them with. Nothing useful left to ask = nothing shown.
// No DOM in here, so the evals run exactly the code the page runs.
//   pick(lines, sit, asked) -> [question]     sit = what the chat is about; asked = everything the user has typed so far
// eslint-disable-next-line no-unused-vars
function makeNext({ router, situation, context }) {
  const grams = s => { const t = String(s).toLowerCase().replace(/[\s?!.,]+|ไหม|มั้ย|คะ|ค่ะ|ครับ/g, ''); return new Set(Array.from({ length: Math.max(1, t.length - 2) }, (_, i) => t.slice(i, i + 3))); };
  // the same question about another plan is a new question
  const plans = q => router.route(q).plans.slice().sort().join();
  // b asks what a asked: most of b is in a. What b adds ("ซื้อเพิ่ม...") makes it a question of its own
  const repeats = (a, b) => {
    if (plans(b) && plans(a) !== plans(b)) return false;
    const x = grams(a), y = [...grams(b)];
    return y.filter(k => x.has(k)).length / y.length > .6;
  };
  const quiet = { grant: () => ({}), compare: () => {}, outcome: () => {} };
  function answerable(q, sit) {
    const R = router.route(q);
    if (R.oos || (R.offtopic && !situation.asksAboutCase(sit, R, q))) return false;
    const m = situation.merge(sit, R, q, {});
    return !!context.build(q, quiet, { carry: m }).linked;
  }
  function pick(lines, sit, asked) {
    const out = [];
    lines.forEach(q => { if (out.length < 2 && ![...asked, ...out].some(a => repeats(a, q)) && answerable(q, sit)) out.push(q); });
    return out;
  }
  return { pick, answerable };
}
