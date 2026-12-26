// Checks an answer after Claude has written it, against the evidence it was given and the result of the rules.
// Plain code, no model call: it finds what can be compared (citations, numbers, policy edition, covered or not), and
// says nothing about the wording. For now the page only logs what it finds (POST /api/checks); nothing is shown.
// No DOM in here, so eval/eval_check.mjs runs exactly the code the page runs.
//   check({ text, ctx, plans, covs, facts, ok, asked, prior }) -> { flags: [{ kind, level, about, note }], cited, numbers }
//     ctx    evidence sent to Claude (null when it answered from the conversation alone)
//     plans, covs, facts   what the question is about, as merged from the chat (plans [] = across plans)
//     ok     clause ids that may be cited ({ has })               asked / prior   the user's messages / earlier answers
// eslint-disable-next-line no-unused-vars
function makeChecker(D, rules) {
  const CITE = /\[\[\s*([a-z0-9_]+)\s*\]\]/gi;
  const uniq = xs => [...new Set(xs)];
  const planName = id => (D.plans.find(p => p.id === id) || { name: id }).name;
  const DETAILS_OF = {};
  Object.values(D.details).forEach(d => d.clauses.forEach(k => (DETAILS_OF[k] = DETAILS_OF[k] || []).push(d)));

  // ---------- numbers with their unit: "ร้อยละ 70", "70 %", "เจ็ดสิบเปอร์เซ็นต์" are all 70% ----------
  const DIGIT = { หนึ่ง: 1, เอ็ด: 1, สอง: 2, ยี่: 2, สาม: 3, สี่: 4, ห้า: 5, หก: 6, เจ็ด: 7, แปด: 8, เก้า: 9 };
  const TENS = { สิบ: 10, ร้อย: 100, พัน: 1e3, หมื่น: 1e4, แสน: 1e5 };
  const WORDS = [...Object.keys(DIGIT), ...Object.keys(TENS), 'ล้าน'].join('|');
  const UNIT = '%|มก%|บาท|วัน|เดือน|ปี|ชั่วโมง|กิโลเมตร|เท่า';
  function wordNumber(w) {
    let total = 0, part = 0, d = 0;
    w.match(new RegExp(WORDS, 'g')).forEach(t => {
      if (DIGIT[t]) d = DIGIT[t];
      else if (TENS[t]) { part += (d || 1) * TENS[t]; d = 0; }
      else { total += (part + d || 1) * 1e6; part = d = 0; }
    });
    return total + part + d;
  }
  const WORD_NUM = new RegExp(`((?:${WORDS})+)\\s?(?=บาท|วัน|เดือน|ปี|ชั่วโมง|เท่า|%)`, 'g');
  const plain = s => String(s || '').replace(/[๐-๙]/g, c => '๐๑๒๓๔๕๖๗๘๙'.indexOf(c)).replace(/(\d),(?=\d{3})/g, '$1')
    .replace(/มิลลิกรัม\s*เปอร์เซ็นต์/g, 'มก%').replace(/เปอร์เซ็นต์/g, '%')
    .replace(/ร้อยละ\s*(\d+(?:\.\d+)?)/g, '$1%').replace(WORD_NUM, (m, w) => wordNumber(w) + ' ')
    .replace(/(\d+)\s*(ปี|เดือน|วัน)ครึ่ง/g, '$1.5 $2');
  const NUM = new RegExp(`(\\d+(?:\\.\\d+)?)(?:\\s*(?:-|–|ถึง)\\s*(\\d+(?:\\.\\d+)?))?\\s*(ล้าน|แสน|หมื่น|พัน)?\\s*(${UNIT})`, 'g');
  function numbers(text) {
    const s = plain(text), out = [];
    for (const m of s.matchAll(NUM)) {
      const by = m[3] === 'ล้าน' ? 1e6 : TENS[m[3]] || 1;
      [m[1], m[2]].filter(Boolean).forEach(v => out.push({ key: +v * by + m[4], v: +v * by, u: m[4], before: s.slice(Math.max(0, m.index - 24), m.index) }));
    }
    // a table whose heading says "(ร้อยละ)" gives bare numbers in its rows
    if (/\(ร้อยละ\)/.test(text)) for (const m of s.matchAll(/\|\s*(\d+(?:\.\d+)?)\s*(?=\n|$)/g)) out.push({ key: +m[1] + '%', v: +m[1], u: '%', before: '' });
    return out;
  }
  const keys = text => new Set(numbers(text).map(n => n.key));
  // "ลดปีละ 10%" is a step between two rates of the cited clause, not a number written in it
  const isStep = (n, list) => { const vs = uniq(list.filter(x => x.u === n.u).map(x => x.v)).sort((a, b) => a - b);
    return /ละ\s*$/.test(n.before) && vs.some((v, i) => i && v - vs[i - 1] === n.v); };

  // "6,000 + 2,000 = 8,000 บาท" and "วันละ 200 บาท 20 วัน = 4,000 บาท": worked out from numbers written next to it
  // (the daily rate may stand in an earlier paragraph, but only a rate: "วันละ 200 บาท")
  const isMade = (n, near, all) => { const same = near.filter(x => x.u === n.u && x.key !== n.key).map(x => x.v), days = near.filter(x => x.u === 'วัน').map(x => x.v);
    const daily = all.filter(x => x.u === 'บาท' && x.key !== n.key && /วันละ\s*$/.test(x.before)).map(x => x.v);
    return n.u === 'บาท' && (same.some((a, i) => same.some((b, j) => i < j && a + b === n.v)) || [...same, ...daily].some(a => days.some(d => a * d === n.v))); };

  const known = k => Object.hasOwn(D.clauses, k);   // an answer can cite anything, also "constructor"
  const clauseText = k => { const c = known(k) && D.clauses[k]; return c ? [c.text, c.meaning, ...(DETAILS_OF[k] || []).map(d => d.name + ' ' + (d.desc || ''))].filter(Boolean).join('\n') : ''; };
  // "ข้อ 2. การชดใช้ความเสียหายต่อรถยนต์" is a heading: its text sits in the clauses under it
  const headingOnly = k => { const t = D.clauses[k].text.trim(); return t.length < 60 && !t.includes('\n') && /^ข้อ\s*\d+\./.test(t); };

  // ---------- covered or not, as the answer says it ----------
  const NEG = /ไม่(?:ให้ความ|ได้รับความ|ได้รับการ|อยู่ในความ|มีความ|ได้)?(?:คุ้มครอง|ชดใช้)|ไม่จ่าย|ไม่ซ่อม(?=รถ|ให้)|ไม่ได้รับ(?:ค่าเสียหาย|ค่าสินไหม|การชดใช้)|เคลม(?:(?!ได้|เพราะ|ถ้า|หาก|แต่|ที่ไม่)[^\n]){0,60}ไม่ได้(?=ค่ะ|คะ|นะ|เลย|เพราะ|เนื่องจาก|แต่|ถ้า|\s|$)|(?:ซ่อม|จ่าย)(?:(?!ได้|เพราะ|ถ้า|หาก|แต่|ที่ไม่|บอก|ระบุ|แจ้ง|หา|รู้)[^\s]){0,40}ไม่ได้(?=ค่ะ|คะ|นะ|เลย|เพราะ|เนื่องจาก|แต่|\s|$)|ไม่สามารถเคลม/g;
  const POS = /(?<!ความ|เงื่อนไข|ข้อตกลง)คุ้มครอง|(?:ได้รับ|อยู่ใน)ความคุ้มครอง|(?:บริษัท|ประกัน(?:ภัย)?(?:\s*(?:ประเภท|ชั้น)?\s*[1-5]\+?\s)?)[^\s]{0,14}(?:จ่าย|ชดใช้)|เคลม(?:(?!ไม่|เพราะ|ถ้า|หาก|แต่)[^\s]){0,40}ได้|(?:บริษัท|ประกัน)(?:จะ|ช่วย)?(?<!ไม่)ซ่อม(?:(?!ไม่)[^\s]){0,24}ให้|(?<!ไม่)ซ่อมรถ[^\s]{0,12}(?:(?<!ไม่)ได้|ให้)|(?<!ไม่)ได้รับ(?:ค่าเสียหาย|ค่าสินไหม|การชดใช้)/;
  // "ถ้าเป็นประเภท 3" names the plan; it is not a condition on what happened
  // and "ถ้าไม่มีเอกสารแนบท้าย" is the plan as it is sold
  const PLAN_IF = /(?:ถ้า|หาก)[^\n]{0,30}?ไม่(?:มี|ได้ซื้อ|ได้ทำ)[^\s]{0,12}(?:เอกสารแนบท้าย|ส่วนขยาย)|(?:ถ้า|หาก)(?:กรมธรรม์)?(?:เป็น|ทำ|มี)?\s*(?:แผน|ประกัน)?\s*(?:EV\s*)?(?:ประเภท|ชั้น)/g;
  const COND = /ถ้า|หาก|เว้นแต่|ขึ้นกับ|ขึ้นอยู่กับ|ต่อเมื่อ|กรณีที่|เฉพาะ|ต้องดูว่า/;
  const OWN = /รถ(?:ยนต์)?(?:ของ)?(?:คุณ|เรา|ผู้เอาประกัน|ตัวเอง)|ตัวรถ|ค่าซ่อมรถ(?!(?:ยนต์)?(?:ของ|ให้|คัน)?(?:คู่กรณี|บุคคลภายนอก|ผู้เสียหาย|คนอื่น|อีกฝ่าย|อื่น|พ่อ|แม่|พี่|น้อง|เพื่อน|แฟน|ภรรยา|สามี|ลูก))|รถหาย/, THIRD = /คู่กรณี|บุคคลภายนอก|ผู้เสียหาย|คนอื่น|อีกฝ่าย/;
  const SIDE = { bi: 'third', pd: 'third', col: 'own', nocp: 'own', flood: 'own', theft: 'own', fire: 'own' };
  // a citation closes a sentence when the next one starts with another plan: "2+ ไม่คุ้มครอง [[..]] ประเภท 1 อาจต้อง ..."
  const NEXT_PLAN = /(?:\[\[\s*[a-z0-9_]+\s*\]\]\s*)+(?=(?:สำหรับ|แผน|ประกัน)?\s*(?:EV\s*)?(?:ประเภท|ชั้น|พ\.ร\.บ))/gi;
  function statements(text) {
    const out = []; let side = null;
    text.replace(NEXT_PLAN, 'ค่ะ ').replace(CITE, ' ').split('\n').forEach(line => {
      const head = /^\s*(?:#+|[-•*]?\s*\*\*)/.test(line);
      line.replace(/[*#|]/g, ' ').split(/(?:ค่ะ|คะ)(?=\s|$)|\s(?=แต่|ส่วน|ถ้า|หาก|แม้)/).forEach((s, i) => {
        // "ชนกับรถคู่กรณี" names the event, not whose damage it is
        // so do "ไม่มีคู่กรณี" and "แจ้งคู่กรณีไม่ได้"
        // and "นอกอาณาเขตที่คุ้มครอง", "เอกสารแนบท้ายคุ้มครองภัยน้ำท่วม" are names, not verdicts
        const t = s.replace(/ชน(?:กับ)?รถ(?:ของ)?(?:คู่กรณี|คนอื่น|คันอื่น)/g, ' ').replace(/(?:ไม่มี|แจ้ง(?:ตัว)?|รู้(?:จัก|ตัว)?)คู่กรณี/g, ' ').replace(/(อาณาเขต|เอกสารแนบท้าย)(?:ที่)?คุ้มครอง/g, '$1');
        const o = t.search(OWN), h = t.search(THIRD);
        if (o >= 0 || h >= 0) side = h < 0 || (o >= 0 && o < h) ? 'own' : 'third';
        else if (head && i === 0) side = null;
        const neg = NEG.test(t); NEG.lastIndex = 0;
        const pos = POS.test(t.replace(NEG, ' '));
        if (neg || pos) out.push({ side, neg, pos, cond: COND.test(t.replace(PLAN_IF, ' ')), plans: [...namedPlans(s)] });
      });
    });
    return out;
  }
  // "ถ้าคนขับประมาท ... ไม่จ่าย" / "ถ้าไม่ได้เกิดจากความประมาท ... คุ้มครอง": which way each side of the driver's fault is said to go.
  // "เกิดจากความประมาทหรือไม่ ถ้าเข้าข้อใดข้อหนึ่ง ..." points back at the side named just before
  const FAULT = /ประมาท|(?:เป็น)?ฝ่าย(?:ที่)?(?:ผิด|ประมาท)/, NO_FAULT = /(?:ไม่|มิ)(?:ได้|ใช่)?[^\s]{0,14}(?:ประมาท|ฝ่ายผิด)/;
  const OTHER_IF = /ระบุชื่อ|บริษัทเดียวกัน|ลากจูงโดยสภาพ|ห้ามล้อ|ดำเนินคดี|คู่กรณี(?:เป็น)?(?:ฝ่าย)?(?:ผิด|ประมาท)/;
  function faultSides(text) {
    const out = []; let asked = null;
    text.replace(CITE, ' ').split('\n').forEach(line => line.replace(/[*#|]/g, ' ').split(/(?:ค่ะ|คะ)(?=\s|$)|\s?(?=แต่ถ้า|แต่หาก|ถ้า|หาก(?!จะ))/).forEach(s => {
      const back = /^(?:แต่)?(?:ถ้า|หาก)(?:เข้า|ใช่|เป็นเช่นนั้น|เป็นไปตาม)/.test(s) && asked;
      if (/^(?:แต่)?(?:ถ้า|หาก)/.test(s) && (FAULT.test(s) || back) && !OTHER_IF.test(s)) {
        const t = s.replace(/ชน(?:กับ)?รถ(?:ของ)?(?:คู่กรณี|คนอื่น|คันอื่น)/g, ' ');
        // an exclusion that does not apply = paid; one that applies = not paid
        const off = /ข้อยกเว้น[^\n]*?(?:ไม่(?:ถูก)?(?:นำ)?[^\s]{0,6}(?:มา)?ใช้|ไม่มีผล)|ไม่(?:ถูก)?นำ[^\n]{0,30}ข้อยกเว้น/.test(t), neg = NEG.test(t); NEG.lastIndex = 0;
        const pos = off || POS.test(t.replace(NEG, ' ').replace(FAULT, ' '));
        if (pos !== neg) out.push({ fault: back && !FAULT.test(s) ? asked.fault : !NO_FAULT.test(s), pos });
      }
      const q = s.match(/[^\s]*(?:ประมาท|ฝ่ายผิด)[^\n]{0,40}หรือไม่/);
      if (q) asked = { fault: !NO_FAULT.test(q[0]) };
    }));
    return out;
  }
  // "ภายใน 12 นับแต่วันเกิดเหตุ": 12 of what
  const NO_UNIT = /(?:ภายใน|ไม่เกิน|ไม่ต่ำกว่า|อย่างน้อย|สูงสุด|ตั้งแต่)\s*(\d[\d,.]*)\s*(?=นับ|หลัง|จาก|ค่ะ|คะ|$)/gm;
  const PAY_BACK = /(?:เรียก|ทวง)(?:เงิน)?[^\s]{0,20}คืน(?:จาก[^\s]{0,16}?)?\s*(?:ได้)?ภายใน\s*7\s*วัน/;
  const EXPECT = { covered: 'pos', covered_with_conditions: 'pos', excluded: 'neg', not_covered: 'neg', depends: 'dep' };
  const cellsOf = (plans, covs, facts) => (plans && plans.length ? plans : D.plans.map(p => p.id))
    .flatMap(p => (covs || []).map(c => ({ p, c, r: rules.evaluate({ plan: p, cov: c, facts: facts || {} }) })));

  // ---------- which plan a clause belongs to, and which plans a paragraph names ----------
  const PLANS_OF = {};
  D.plans.forEach(p => (PLANS_OF[p.doc] = PLANS_OF[p.doc] || []).push(p.id));
  function namedPlans(t) {
    const out = new Set(); let s = t.replace(/\s+/g, '');
    s = s.replace(/(?:EV|รถยนต์ไฟฟ้า|รถไฟฟ้า|ไฟฟ้า)(?:แบบ)?(?:ประเภท|ชั้น)([123])/gi, (m, n) => { out.add('ev' + n); return ' '; });
    s = s.replace(/(?:ประเภท|ชั้น|และ|กับ|,)([23])\+/g, (m, n) => { out.add('p' + n + 'p'); return ' '; });
    s.replace(/(?:ประเภท|ชั้น)([1234])(?!\d)/g, (m, n) => { out.add('p' + n); return ' '; });
    if (/พ\.ร\.บ/.test(s)) out.add('cmi');
    return out;
  }

  function check({ text, ctx, plans, covs, facts, ok, asked, prior }) {
    const flags = [], add = (kind, level, about, note) => { if (!flags.some(f => f.kind === kind && f.about === about)) flags.push({ kind, level, about, note }); };
    const blocks = String(text || '').split('\n').filter(l => l.trim()).map(l => ({ t: l, cites: uniq([...l.matchAll(CITE)].map(m => m[1].toLowerCase())) }));
    const cited = uniq(blocks.flatMap(b => b.cites)), real = cited.filter(known);

    // 1. citations: exists and was given to Claude; has text of its own; from the policy the question is about
    cited.forEach(k => {
      if (!known(k) || (ok && !ok.has(k))) add('cite_unknown', 'high', k, 'อ้างข้อที่ไม่อยู่ในข้อมูลที่ส่งให้');
      else if (headingOnly(k)) add('cite_empty', 'high', k, 'ข้อที่อ้างมีแต่หัวเรื่อง ไม่มีเนื้อหารองรับ');
    });
    blocks.forEach(b => {
      const named = namedPlans(b.t.replace(CITE, ' '));
      // an answer about an electric car often says just "ประเภท 1" for the EV wording, so that is not another plan;
      // with no plan known, "ประเภท 1" may mean either wording
      const about = plans && plans.length ? new Set([...plans, ...[...named].filter(p => !plans.includes(p.replace(/^p(?=[123]$)/, 'ev')))])
        : new Set([...named].flatMap(p => /^p[123]$/.test(p) ? [p, p.replace('p', 'ev')] : [p]));
      // "เงื่อนไขรถยนต์ไฟฟ้า ... ไม่ใช้กับปลั๊กอินไฮบริด" cites the EV wording to say that it does not apply
      const notEv = /รถยนต์ไฟฟ้า|รถไฟฟ้า|EV/.test(b.t) && /ไม่(?:ได้)?ใช้กับ|ใช้(?:กับ[^\s]{0,20})?ไม่ได้/.test(b.t);
      if (about.size) b.cites.filter(known).forEach(k => {
        const of = PLANS_OF[D.clauses[k].doc];
        if (of && notEv && of.every(p => p.startsWith('ev'))) return;
        if (of && !of.some(p => about.has(p))) add('edition', 'high', k, 'อ้างกรมธรรม์ ' + of.map(planName).join('/') + ' แต่เรื่องที่ตอบคือ ' + [...about].map(planName).join(', '));
      });
    });

    // 2. numbers: written in a cited clause, or at least in the evidence; the user's own numbers are theirs
    const mine = keys((asked || []).join('\n')), before = keys((prior || []).join('\n'));
    const citedNums = numbers(real.map(clauseText).join('\n')), inCited = new Set(citedNums.map(n => n.key));
    const given = keys([ctx ? JSON.stringify(ctx).replace(/\\n/g, '\n') : '', ...real.map(clauseText)].join('\n'));
    let total = 0;
    const others = numbers(String(text || '').replace(CITE, ' '));
    for (const m of plain(String(text || '').replace(CITE, ' ')).matchAll(NO_UNIT)) add('no_unit', 'high', m[1], 'ตัวเลขไม่มีหน่วยต่อท้าย');
    // the 7 days are the insured's, to pay back what the company paid for them; not a time in which the company asks for it
    if (PAY_BACK.test(String(text || '').replace(CITE, ' '))) add('pay_back', 'low', '7 วัน', 'กำหนด 7 วันเป็นของผู้เอาประกัน ไม่ใช่เวลาที่บริษัทเรียกคืน');
    blocks.forEach((b, i) => {
      const ns = numbers(b.t.replace(CITE, ' ')).filter(n => !mine.has(n.key));
      ns.forEach(n => {
        total++;
        if (inCited.has(n.key) || isStep(n, citedNums) || isMade(n, ns.filter(x => inCited.has(x.key)), others.filter(x => inCited.has(x.key)))) return;
        const say = n.v.toLocaleString('en-US') + ' ' + n.u.replace('มก%', 'มิลลิกรัมเปอร์เซ็นต์');
        if (given.has(n.key) || before.has(n.key)) add('number_source', 'low', say, 'ตัวเลขมีในข้อมูล แต่ไม่อยู่ในข้อที่อ้าง');
        else add('number', 'high', say, 'ไม่พบตัวเลขนี้ในข้อมูลที่ส่งให้');
      });
      if (ns.length && !b.cites.length && !/^\s*\|/.test(b.t)
        && ns.some(n => !blocks.some(x => x !== b && x.cites.length && numbers(x.t.replace(CITE, ' ')).some(y => y.key === n.key))))
        add('no_cite', 'low', 'ย่อหน้าที่ ' + (i + 1), 'มีตัวเลขแต่ไม่มีข้ออ้างอิงในย่อหน้า');
    });

    // 3. covered or not: against the rules, for the user's car and for others. The first firm statement is the answer;
    // what follows it (a charger that is not covered, an exception) may well point the other way
    const said = statements(String(text || '')), wrong = w => w === 'neg' ? 'ตอบว่าคุ้มครอง แต่ผลของระบบคือไม่คุ้มครอง' : 'ตอบว่าไม่คุ้มครอง แต่ผลของระบบคือคุ้มครอง';
    const cells = cellsOf(plans, covs, facts);
    // "ไม่คุ้มครอง" resting on a cited exclusion the rules do not settle (none for wear; the one for theft by people close to the
    // insured covers only some of them) is not a contradiction, only something the rules cannot confirm
    // (care_*: damage added by driving on or leaving the car is the insured's own, which the rules do not work out either)
    const openExcl = of => of.some(x => D.grants[x.p][x.c].details.some(id => { const d = D.details[id];
      return (d.kind === 'excl' || id.startsWith('care_')) && !x.r.applied.includes(id) && (!d.rule || d.rule.partial) && d.clauses.some(k => cited.includes(k)); }));
    // a bought endorsement covers what the plan itself does not: "ประเภท 2 เดิมไม่คุ้มครอง" is true as well
    const planItself = of => of.some(x => D.grants[x.p][x.c].s === 'N' && x.r.outcome !== 'not_covered');
    if (cells.length && !cited.length) add('no_cite', 'high', 'ทั้งคำตอบ', 'ไม่มีข้ออ้างอิงเลย');
    ['own', 'third'].forEach(side => {
      const of = cells.filter(x => SIDE[x.c] === side), want = uniq(of.map(x => EXPECT[x.r.outcome]));
      if (!want.length) return;
      // a statement that does not say whose damage counts only when the question is about one side
      const one = cells.every(x => SIDE[x.c] === side), st = said.filter(s => s.side === side || (s.side === null && one));
      const firm = st.filter(s => !s.cond && s.pos !== s.neg), where = side === 'own' ? 'รถของผู้ถาม' : 'ความเสียหายของคู่กรณี';
      if (want.length === 1) {
        if (want[0] === 'dep') { if (st.length && !COND.test(text)) add('outcome', 'high', where, 'ตอบเป็นข้อยุติ ทั้งที่ผลยังขึ้นกับข้อเท็จจริงที่ไม่รู้'); }
        else if (firm.length && !firm[0][want[0]]) add('outcome', want[0] === 'pos' && (openExcl(of) || planItself(of)) ? 'low' : 'high', where, wrong(want[0]));
        return;
      }
      // plans that differ: only statements that name their plan can be compared
      firm.forEach(s => s.plans.forEach(p => {
        const w = uniq(of.filter(x => x.p === p).map(x => EXPECT[x.r.outcome]));
        if (w.length === 1 && w[0] !== 'dep' && !s[w[0]]) add('outcome', 'high', planName(p) + ' ' + where, wrong(w[0]));
      }));
    });

    // 3b. the driver's fault turned round: what the answer says of each side, against the rules with that side filled in
    const sides = faultSides(String(text || '')), ownCells = cells.filter(x => SIDE[x.c] === 'own');
    if (sides.length && ownCells.length) [true, false].forEach(fault => {
      const f = { ...(facts || {}), fault_not_driver: !fault, ...(fault ? { fault_theirs: false } : { fault_ours: false }) };
      const want = uniq(cellsOf(plans, ownCells.map(x => x.c), f).filter(x => SIDE[x.c] === 'own').map(x => EXPECT[x.r.outcome]));
      const other = uniq(cellsOf(plans, ownCells.map(x => x.c), { ...f, fault_not_driver: fault, ...(fault ? { fault_ours: false } : { fault_theirs: false }) }).map(x => EXPECT[x.r.outcome]));
      if (want.length !== 1 || other.length !== 1 || want[0] === other[0]) return;   // the driver's fault does not decide this case
      if (sides.some(s => s.fault === fault && s.pos !== (want[0] === 'pos'))) add('reversed', 'high', fault ? 'ถ้าคนขับรถเราประมาท' : 'ถ้าคนขับรถเราไม่ได้ประมาท',
        want[0] === 'pos' ? 'ตอบว่าไม่จ่าย แต่ผลของกฎคือจ่าย' : 'ตอบว่าจ่าย แต่ผลของกฎคือไม่จ่าย หรือยังขึ้นกับเรื่องอื่น');
    });

    // 4. deductible: the amounts the rules allow for this case, alone or added up
    const evals = cells.filter(x => SIDE[x.c]);
    if (evals.length && Object.keys(facts || {}).length) {
      const amounts = evals.flatMap(x => x.r.deductibles.flatMap(d => [d.amount, d.amount / d.times]));
      const fine = new Set([...amounts, ...evals.map(x => x.r.deductibles.reduce((s, d) => s + d.amount, 0))]);
      const cleared = new Set(evals.flatMap(x => x.r.cleared.map(d => d.amount)));
      const s = plain(String(text || '').replace(CITE, ' '));
      for (const m of s.matchAll(/ส่วนแรก[^\d\n]{0,30}(\d+)\s*บาท|(\d+)\s*บาทแรก/g)) {
        const v = +(m[1] || m[2]), line = s.slice(s.lastIndexOf('\n', m.index) + 1, m.index);
        if (cleared.has(v) && /ไม่(ต้อง|มี|เสีย)[^\n]{0,25}$/.test(line + m[0].split(/\d/)[0])) continue;   // "ไม่ต้องจ่าย 1,000 บาทแรก"
        const said1 = line.slice(line.search(/(?:(?!(?:ค่ะ|คะ)\s).)*$/)), after = s.slice(m.index + m[0].length, m.index + m[0].length + 24);
        if (COND.test(said1) || /ยกเว้น(?!ภัย)/.test(said1) || /^\s*(?:จะ)?(?:ไม่)?ใช้(?:เฉพาะ|กับ|เมื่อ)/.test(after)) continue;   // "ส่วนแรก 1,000 บาทใช้กับกรณีที่ ...", "ไม่ใช้กับ ..."
        if (THIRD.test(line) && cellsOf(plans, ['pd'], facts).some(x => x.r.deductibles.some(d => d.amount === v))) continue;
        if (!fine.has(v) && !mine.has(v + 'บาท')) add('deductible', 'high', v.toLocaleString('en-US') + ' บาท', 'ส่วนแรกจำนวนนี้ไม่ตรงกับผลของกฎสำหรับเหตุการณ์นี้');
      }
    }
    // no words of the question or the answer in here, so the result can be logged without copying the chat
    return { flags, cited: cited.length, numbers: total };
  }
  return { check, numbers, statements, faultSides };
}
makeChecker.KINDS = { cite_unknown: 'อ้างข้อที่ไม่ได้ส่งให้', cite_empty: 'อ้างข้อที่มีแต่หัวเรื่อง', edition: 'อ้างกรมธรรม์ผิดฉบับ', no_cite: 'ไม่มีข้ออ้างอิง',
  number: 'ตัวเลขไม่มีในข้อมูล', number_source: 'ตัวเลขไม่อยู่ในข้อที่อ้าง', no_unit: 'ตัวเลขไม่มีหน่วย', pay_back: 'บอกผิดว่ากำหนด 7 วันเป็นของใคร', reversed: 'กลับด้านเงื่อนไขเรื่องความประมาท', outcome: 'ผลความคุ้มครองขัดกับกฎ', deductible: 'ส่วนแรกไม่ตรงกับกฎ' };
