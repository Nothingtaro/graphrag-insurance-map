// What a chat has established so far: the car, the plan, what happened, and the facts the user stated.
// A follow-up ("แล้วชั้น 3 ล่ะ", "ผมเป็นฝ่ายผิดครับ") names only what changes; merge() fills in the rest from here, so the
// search and the rules see the whole case. A wrong guess is put right by typing ("ไม่ใช่ชั้น 1 เป็นชั้น 2+", "ผมไม่ได้เมา").
// No DOM in here, so ingest/eval_followup.mjs runs exactly the code the page runs.
//   merge(prev, R, text, opt)   -> { R, facts, query, carried, next }   R = route(text); opt.facts = answers given by button
// eslint-disable-next-line no-unused-vars
function makeSituation(D, rules) {
  const FACT = Object.fromEntries((D.facts || []).map(f => [f.id, f]));
  const FACTOR = new Set((D.factors || []).map(f => f.id));
  const find = (xs, id) => (xs || []).find(x => x.id === id);
  const EV_OF = { p1: 'ev1', p2: 'ev2', p3: 'ev3' }, REG_OF = { ev1: 'p1', ev2: 'p2', ev3: 'p3' };
  const uniq = xs => [...new Set(xs)];
  const norm = x => String(x || '').toLowerCase().replace(/\s+/g, '');
  const empty = () => ({ plans: [], vehicle: null, vflags: [], covs: [], events: [], topics: [], focus: 'cov', facts: {}, unsure: [], q: '' });
  const isEmpty = S => !S || !(S.plans.length || S.vehicle || S.covs.length || S.events.length || S.topics.length || Object.keys(S.facts).length);

  // the wording that fits the car: EV wordings are for battery-electric cars only (route.js does the same for one message)
  function fitPlans(plans, vehicle, vflags) {
    if (vflags.includes('ask_vehicle')) return uniq(plans.flatMap(p => EV_OF[p] ? [p, EV_OF[p]] : REG_OF[p] ? [REG_OF[p], p] : [p]));
    if (!vehicle || vehicle.electric === null) return plans;
    return uniq(plans.map(p => (vehicle.electric ? EV_OF[p] : REG_OF[p]) || p));
  }

  // ---------- is this message a follow-up, or a new question the router did not recognise? ----------
  // What is left after the words a follow-up is made of (plan names, question words, polite endings, numbers) says so:
  // "แล้วชั้น 3 ล่ะ" leaves nothing, "ขับรถตกหลุมช่วงล่างพัง" leaves the new subject.
  const FILLER = new RegExp(['แล้ว', 'งั้น', 'ถ้า(เป็น|เกิด|หาก|ว่า)?', 'กรณี', 'ส่วน(?!แรก)', 'เปลี่ยน(เป็น)?', 'ล่ะ', 'ละ', 'หละ', 'นะ', 'อ่ะ', 'อะ', 'ครับ', 'คับ', 'ค่ะ', 'คะ', 'จ้า', 'หน่อย',
    'ผม', 'ฉัน', 'ดิฉัน', 'หนู', 'เรา', 'เขา', 'รถ', 'คัน(นี้|นั้น)?', 'ของ', 'ใช้', 'มา', 'ไป', 'อยู่', 'เป็น', 'คือ', 'ที่', 'ก็', 'ยัง', 'จะ', 'ต้อง', 'ให้', 'กับ', 'และ', 'หรือ',
    'evประเภท', 'รถไฟฟ้า', 'ประเภท', 'ชั้น', 'แผน', 'พลัส', 'บริษัท', 'ประกัน(ภัย)?', 'คุ้มครอง', 'จ่าย', 'เคลม', 'ซ่อม', 'วงเงิน', 'เงิน', 'ค่าเสียหายส่วนแรก', 'ค่า', 'ส่วนแรก', 'สูงสุด', 'ทั้งหมด', 'เต็ม',
    'ไหม', 'มั้ย', 'หรือเปล่า', 'รึเปล่า', 'หรือไม่', 'ไม่(ใช่|เคย|ได้|มี)?', 'ใช่', 'ได้', 'มี', 'เท่า(ไหร่|ไร)', 'กี่', 'เปอร์เซ็นต์', 'บาท', 'ปี', 'เดือน', 'วัน', 'ครั้ง', 'ครึ่ง', 'ยังไง', 'อย่างไร', 'อะไร', 'บ้าง', 'เมื่อ', 'ภายใน',
    'เหมือน(กัน|เดิม)?', 'ต่าง(กัน)?', 'ผล', 'เอง', 'ด้วย', 'นี้', 'นั้น', 'อีก', 'อื่น', 'ทุก', 'แต่ละ', 'เพิ่ม', 'จริงๆ', 'ที่จริง', 'ขอโทษ', 'พิมพ์ผิด', 'ตอน', 'คน(ขับ)?', 'ขับ', 'ขณะ', 'แจ้ง',
    '[0-9+.,%?!/“”"\'()-]+'].sort((a, b) => b.length - a.length).join('|'), 'g');
  const FACTOR_WORDS = [...(D.factors || [])].flatMap(f => f.syn).map(norm).filter(Boolean).sort((a, b) => b.length - a.length);
  const LEAD = /^(แล้ว|งั้น|ส่วน(?!แรก)|ถ้า|กรณี|เปลี่ยนเป็น|จริงๆ|ที่จริง|ขอโทษ|พิมพ์ผิด|ไม่ใช่)/;
  const CAR = [...((D.vehicles || {}).models || []), ...((D.vehicles || {}).brands || [])];
  function residue(text, cars) {
    let n = norm(text);
    // the car's own name is not a new subject ("รถผมเป็น BYD Atto 3")
    (cars || []).forEach(c => [c.name, ...((find(CAR, c.id) || {}).alias || [])].map(norm).sort((a, b) => b.length - a.length).forEach(a => { n = n.split(a).join('|'); }));
    FACTOR_WORDS.forEach(w => { n = n.split(w).join('|'); });
    return n.replace(FILLER, '|').replace(/\|/g, '');
  }
  const isFollow = (text, cars) => residue(text, cars).length <= (LEAD.test(norm(text)) ? 12 : 5);

  const ACROSS = /(แผน|ชั้น|ประเภท|แบบ|ประกัน)(ไหน|อะไร|อื่น)|ทุก(แผน|ชั้น|ประเภท|แบบ)|แต่ละ(แผน|ชั้น|ประเภท)/;
  const VERSUS = /ต่างจาก|ต่างกับ|ต่างกัน|เทียบกับ|ดีกว่า|เหมือนกับ/;

  // a newly stated fact beats one stated earlier: drop the earlier ones it rules out
  function mergeFacts(old, now) {
    const out = { ...old };
    Object.entries(now).forEach(([id, val]) => {
      const f = FACT[id]; if (!f) return;
      Object.keys(out).forEach(k => {
        if (k === id || !FACT[k]) return;
        const says = val === true ? (f.implies || {})[k] : undefined;         // the new fact settles k
        const needs = out[k] === true ? (FACT[k].implies || {})[id] : undefined;   // k settles the new fact
        if ((says !== undefined && says !== out[k]) || (needs !== undefined && needs !== val)) delete out[k];
      });
      out[id] = val;
    });
    return out;
  }

  // questions with no insurance word of their own that still ask about the case ("วงเงินเท่าไหร่", "ใช้มา 3 ปี ได้กี่เปอร์เซ็นต์")
  const ASKS = ['amount', 'compare', 'procedure', 'rights', 'deadline', 'recovery'];
  // ("แล้วทุกแผนล่ะ" asks about what happened across all plans)
  const asksAboutCase = (S, R, text) => !isEmpty(S) && R.offtopic && isFollow(text)
    && (R.qtype.some(t => ASKS.includes(t)) || (ACROSS.test(norm(text)) && (S.covs.length > 0 || S.events.length > 0)));

  // ---------- the user puts right something the chat holds ----------
  // route() lists every plan and car type it sees, the denied one too, so what follows "ไม่ใช่" is taken out here.
  // Only what the chat already holds can be denied: in a first message the same words are part of the question.
  const NOT_PLAN = /ไม่ใช่(?:แผน|ประกัน|รถไฟฟ้า|ev)*(?:ชั้น|ประเภท)([123])(\+|พลัส)?/g;
  const NOT_EV = /ไม่ใช่(?:รถ(?:ยนต์)?)?(?:ไฟฟ้า|ev)(?!ประเภท|ชั้น)|(?:เป็น|คือ|ใช้)รถ(?:ยนต์)?(?:น้ำมัน|เบนซิน|ดีเซล)/;
  const HAS_LICENSE = /(?<!ไม่|ไม่ได้|ไม่เคย)มีใบขับขี่(?!ไหม|มั้ย|หรือ|รึ|แต่)/;
  function corrected(S, R, text) {
    const n = norm(text), r = { ...R }, facts = {};
    let fixed = false;
    const no = [...n.matchAll(NOT_PLAN)].map(m => 'p' + m[1] + (m[2] ? 'p' : '')).flatMap(p => [p, EV_OF[p]]).filter(p => S.plans.includes(p));
    if (no.length) {
      const gone = new Set(no.flatMap(p => [p, EV_OF[p], REG_OF[p]]));
      r.plans = R.plans.filter(p => !gone.has(p));
      S = { ...S, plans: S.plans.filter(p => !gone.has(p)) };
      if (r.plans.length < 2 && !VERSUS.test(n)) r.qtype = R.qtype.filter(t => t !== 'compare');
      fixed = true;
    }
    if (((S.vehicle && S.vehicle.electric === true) || S.plans.some(p => REG_OF[p])) && NOT_EV.test(n) && !(R.vehicle && R.vehicle.cars.length)) {
      r.vehicle = { ...(R.vehicle || S.vehicle), cars: [], electric: false, unknown_words: [] };
      if (r.plans.join() === 'ev1,ev2,ev3') { r.plans = []; r.qtype = r.qtype.filter(t => t !== 'compare'); }
      fixed = true;
    }
    if (S.facts.ds_no_license === true && HAS_LICENSE.test(n)) { facts.ds_no_license = false; fixed = true; }
    return { S, r, facts, fixed };
  }

  const BLANK = { plans: [], covs: [], topics: [], events: [], factors: [], definitions: [], flags: [], vehicle: null, deadlines: false, recovery: false, qtype: ['covered'], oos: null };
  function merge(prev, R, text, opt) {
    const given = (opt || {}).facts || null, had = !isEmpty(prev);
    // an answer given by button repeats the question's words; only the fact it settles counts
    const fix = given || !had ? { S: prev || empty(), r: given ? { ...R, ...BLANK } : R, facts: {}, fixed: false } : corrected(prev, R, text);
    const { S, r } = fix;

    const newCar = !!(r.vehicle && (r.vehicle.cars.length || r.vehicle.electric !== null));
    const vehicle = newCar ? r.vehicle : S.vehicle || r.vehicle;
    const vflags = newCar ? r.flags.filter(f => f === 'ask_vehicle' || f === 'not_bev') : S.vflags;
    // an electric car with no plan named makes route() list all three EV wordings: not a choice the user made
    const guessed = r.plans.join() === 'ev1,ev2,ev3';
    const named = r.plans.length > 0 && !(guessed && S.plans.length);
    // "แผนไหนคุ้มครองบ้าง" asks across plans, so the one being discussed is let go; "ต่างจากชั้น 2 ยังไง" compares with it
    const across = !given && !named && ACROSS.test(norm(text));
    let plans = named ? r.plans : across ? (guessed ? r.plans : []) : S.plans.length ? S.plans : r.plans;
    if (named && r.plans.length === 1 && S.plans.length === 1 && VERSUS.test(norm(text))) plans = uniq([...S.plans, ...r.plans]);
    if (named !== newCar) plans = fitPlans(plans, vehicle, vflags);

    const subject = r.covs.length || r.events.length || r.topics.length;
    const incident = r.covs.length > 0 || r.events.length > 0;
    const follow = !!given || !had || fix.fixed || isFollow(text, newCar ? r.vehicle.cars : null) || (r.deadlines && !subject) || (r.recovery && !subject);
    // a new event, or a question that names both a plan and what happened, stands on its own; so does an unrecognised subject.
    // "แล้วถ้าชนเสาล่ะ" changes the event of the case being discussed, so what is known about the driver stays
    const newCase = (r.events.length > 0 && !LEAD.test(norm(text))) || (named && incident) || (!subject && !r.definitions.length && !follow);
    const stated = given ? {} : { ...(rules ? rules.factsFrom(r, text) : {}), ...fix.facts };
    const facts = mergeFacts(newCase ? {} : S.facts, { ...stated, ...Object.fromEntries(Object.entries(given || {}).filter(([, v]) => v !== null)) });
    const unsure = uniq([...(newCase ? [] : S.unsure), ...Object.entries(given || {}).filter(([, v]) => v === null).map(([k]) => k)]).filter(k => facts[k] === undefined);

    let covs = r.covs, events = r.events, topics = r.topics, fromCase = false;
    if (!subject && !r.definitions.length && follow && had) {
      const about = r.factors.length || given ? 'cov' : S.focus;
      if (about === 'topic' && S.topics.length) { topics = S.topics; fromCase = true; }
      else if (S.covs.length || S.events.length) { covs = S.covs; events = S.events; fromCase = true; }
      else fromCase = !!S.q;
    }
    const keptFacts = newCase ? [] : Object.keys(S.facts).filter(k => facts[k] === S.facts[k] && !(k in stated) && !(given && k in given));
    // a follow-up about a topic (a discount, a cancellation) has no use for who was at fault
    const useFacts = topics.length && !covs.length ? stated : facts;
    const factors = uniq([...r.factors, ...Object.keys(useFacts).filter(k => useFacts[k] === true && FACTOR.has(k) && keptFacts.includes(k))]);

    const electric = vehicle ? vehicle.electric : null;
    const flags = uniq([...r.flags.filter(f => !(S.vehicle && f === 'unknown_vehicle')), ...(newCar ? [] : vflags),
      ...(electric === true && plans.some(p => !EV_OF[p] && !p.startsWith('ev') && p !== 'cmi') ? ['ev_no_variant'] : [])]);
    const qtype = [...r.qtype];
    if (plans.length > 1 && !qtype.includes('compare')) qtype.push('compare');

    const carried = [];
    if (had) {
      if (!newCar && S.vehicle) carried.push(...S.vehicle.cars.map(c => c.name));
      if (!named && !across && S.plans.length) carried.push(...plans.map(p => find(D.plans, p).name));
      if (fromCase) carried.push(...(topics.length && !r.topics.length ? topics.map(t => find(D.topics, t).name) : covs.map(covName)));
      if (useFacts === facts) carried.push(...keptFacts.map(k => factLabel(k, facts[k])));
    }
    const said = uniq(carried);
    const next = { plans, vehicle, vflags, covs: incident ? r.covs : newCase ? [] : S.covs, events: incident ? r.events : newCase ? [] : S.events,
      topics: r.topics.length ? r.topics : newCase ? [] : S.topics, focus: incident ? 'cov' : r.topics.length ? 'topic' : newCase ? 'cov' : S.focus,
      facts, unsure, q: subject || newCase || !S.q ? text : S.q };
    return { R: { ...r, plans, covs, events, topics, factors, vehicle, flags, qtype, offtopic: false }, facts: useFacts, unsure, carried: said,
      query: fromCase && S.q ? S.q + ' ' + text : text, next };
  }

  // ---------- names as the page writes them ----------
  const covName = id => find(D.coverages, id).name.replace(/^รถเราเสียหาย:\s*/, '');
  // names in the data list several wordings ("เมาสุรา (เกินเกณฑ์)", "ใบขับขี่ชั่วคราว / ถูกพักใช้"); the first one is enough
  const short = s => s.split(/ \/ | \(/)[0].trim();
  const factLabel = (id, val) => val ? short(FACT[id].name) : FACT[id].no || 'ไม่ใช่: ' + short(FACT[id].name);
  return { empty, merge, asksAboutCase, covName, short };
}
