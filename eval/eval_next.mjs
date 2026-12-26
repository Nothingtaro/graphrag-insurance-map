// The follow-up questions under an answer: the line Claude writes them on never shows in the answer, also while it streams in,
// and the page offers only questions it can answer (public/js/prompt.js, next.js). No LLM call.
//   node eval/eval_next.mjs [--strict]
import { D, PR, NX, ST, play } from './chat_replay.mjs';

let bad = 0, n = 0;
const ok = (name, pass, got) => { n++; if (!pass) { bad++; console.log('FAIL', name, JSON.stringify(got)); } };

// 1. ways the line has been or could be written; each one goes, whole and letter by letter
const A = 'เคลมไม่ได้ค่ะ ค่าซ่อมคุณต้องจ่ายเอง [[t5_rp10_1]]', Q = 'แผนไหนเคลมได้บ้าง', Q2 = 'ซื้อเพิ่มได้ไหมคะ';
const LINES = [['\n>>ถามต่อ: ' + Q, [Q]], ['\n\n>>ถามต่อ: -', []], ['\n**>>ถามต่อ:** ' + Q + ' | ' + Q2, [Q, Q2]], ['\n>> ถามต่อ : ' + Q, [Q]], ['\n>ถามต่อ: ' + Q, [Q]],
  ['\n> >ถามต่อ: ' + Q, [Q]], ['\nถามต่อ: ' + Q + ' | ' + Q2, [Q, Q2]], ['\n**ถามต่อ:** ' + Q, [Q]], ['\n>>ถามต่อ:\n- ' + Q + '\n- ' + Q2, [Q, Q2]], ['\n>>ถามต่อ:\n1. ' + Q, [Q]],
  ['\n>>ถามต่อ: ' + Q + ' [[t1_s4_1]]', [Q]], ['\n&gt;&gt;ถามต่อ: ' + Q, [Q]], [' >>ถามต่อ: ' + Q, [Q]], ['\n__>>ถามต่อ__: ' + Q, [Q]], ['\n>>ถามต่อ ' + Q, [Q]],
  ['\n>>ถามต่อ: <img src=x onerror=alert(1)> เคลม', []], ['\n>>ถามต่อ: ' + 'ก'.repeat(200), []], ['\n>>ถามต่อ: ' + [Q, Q2, 'ต้องแจ้งเหตุภายในกี่วัน'].join(' | '), [Q, Q2]]];
for (const [line, want] of LINES) {
  const text = A + line, name = JSON.stringify(line.slice(0, 40));
  ok('answer without ' + name, PR.cutNext(text) === A, PR.cutNext(text).slice(A.length));
  ok('questions of ' + name, JSON.stringify(PR.nextLines(text)) === JSON.stringify(want), PR.nextLines(text));
  const leak = Array.from({ length: line.length + 1 }, (_, i) => PR.cutNext(text.slice(0, A.length + i), true)).find(s => !A.startsWith(s));
  ok('while streaming ' + name, leak === undefined, leak && leak.slice(A.length));
}
// ... and words of the answer that only look like it stay
for (const t of ['ค่าปรับ >> ถามบริษัทก่อนค่ะ\nแล้วค่อยเคลม', 'ข้อ 1 ค่ะ\n> ถ้าเมา ไม่จ่าย\nข้อ 2 ค่ะ', 'ถ้าไม่แน่ใจ ถามต่อได้เลยค่ะ', '**รถคุณ:** ไม่จ่าย\n**คู่กรณี:** จ่าย']) ok('kept ' + t.slice(0, 20), PR.cutNext(t) === t, PR.cutNext(t));

// 2. which ones are shown: answerable, new, two at most
const flood = play(['ประกัน 2+ น้ำท่วมรถ เคลมได้ไหม']).at(-1).m.next, said = ['ประกัน 2+ น้ำท่วมรถ เคลมได้ไหม'];
const pick = (lines, asked = said) => NX.pick(lines, flood, asked);
ok('the same question again is dropped', !pick(['ประกัน 2+ น้ำท่วมรถเคลมได้ไหมคะ']).length, pick(['ประกัน 2+ น้ำท่วมรถเคลมได้ไหมคะ']));
ok('the same question about another plan is kept', pick(['ประกัน 1 น้ำท่วมรถ เคลมได้ไหม', 'ประเภท 1 น้ำท่วมรถ เคลมได้ไหม']).length === 1, pick(['ประเภท 1 น้ำท่วมรถ เคลมได้ไหม']));
ok('one the documents do not cover is dropped', !pick(['ประกันสุขภาพจ่ายค่ารักษาเท่าไหร่', 'วันนี้กินอะไรดี', 'ขอเบอร์โทรบริษัทหน่อย']).length, pick(['ประกันสุขภาพจ่ายค่ารักษาเท่าไหร่', 'วันนี้กินอะไรดี', 'ขอเบอร์โทรบริษัทหน่อย']));
ok('two at most', pick(['ซื้อความคุ้มครองน้ำท่วมเพิ่มได้ไหม', 'ชนเสาเอง 2+ เคลมได้ไหม', 'รถหาย 2+ จ่ายเท่าไหร่']).length === 2, pick(['ซื้อความคุ้มครองน้ำท่วมเพิ่มได้ไหม', 'ชนเสาเอง 2+ เคลมได้ไหม', 'รถหาย 2+ จ่ายเท่าไหร่']));

// 3. the prepared answers: every follow-up written for them is one the page would show
D.questions.forEach(q => {
  const sit = { ...ST.empty(), plans: [...new Set(q.grants.map(g => g[0]))], covs: [...new Set(q.grants.map(g => g[1]))], q: q.label }, got = NX.pick(q.next || [], sit, [q.label]);
  ok(q.id + ' offers its follow-ups', q.next.length > 0 && got.length === q.next.length, got);
});

// 4. Claude is asked for them only together with evidence to choose from
ok('asked for with evidence', PR.message({ text: 'x', ctx: {} }).includes('>>ถามต่อ:') && !PR.message({ text: 'x' }).includes('>>ถามต่อ:'), 'NEXT');

console.log(`follow-up suggestions: ${n - bad}/${n} checks passed`);
if (bad && process.argv.includes('--strict')) process.exitCode = 1;
