(function () {
  const D = DATA;
  // the graph is drawn on a canvas, so it takes its colours from here and not from the style sheet; one set per theme (theme.js)
  const LIGHT = { surf: '#FFFFFF', plan: '#1B2B48', onPlan: '#FFFFFF', line: '#AEB8C4', ink: '#1B2B48', ink2: '#4A5872', paper: '#F4F6F8', cov: '#0F7B6C', cond: '#A86A12', no: '#B5412E', ev: '#6B7685', sheet: '#3F4B5E',
    nodeCov: '#2F6DB5', nodeCond: '#C2860F', nodeDed: '#7A5AA6', nodeExcl: '#B5412E', nodeExc: '#0F7B6C', nodeNote: '#8A94A3',
    nodeBen: '#2F7FA6', nodeTopic: '#55627A', nodeVehicle: '#334155', nodeEvent: '#0E7490', nodeFactor: '#7C3AED' };
  const DARK = { surf: '#171E2B', plan: '#DCE4F1', onPlan: '#131A26', line: '#4B586D', ink: '#E4EAF3', ink2: '#B2BCCB', paper: '#10161F', cov: '#45AD99', cond: '#D79A3E', no: '#DE7564', ev: '#8794A7', sheet: '#55637A',
    nodeCov: '#6FA0DC', nodeCond: '#D79A3E', nodeDed: '#A88BD0', nodeExcl: '#DE7564', nodeExc: '#45AD99', nodeNote: '#8794A7',
    nodeBen: '#5AA9CE', nodeTopic: '#8C9AB2', nodeVehicle: '#9FB0C8', nodeEvent: '#4FB3C9', nodeFactor: '#A78BFA' };
  const C = { ...(THEME.dark() ? DARK : LIGHT) };
  const FONT = 'IBM Plex Sans Thai, sans-serif';
  // graph labels shared with the retrieval module (public/js/context.js)
  const { STATUS, KIND } = makeContext.LABELS;
  const STATUS_EDGE = { C: 'คุ้มครอง', K: 'มีเงื่อนไข', N: 'ไม่คุ้มครอง' };
  const KIND_EDGE_TH = { cond: 'ต้องเป็นไปตาม', ded: 'มีส่วนแรก', excl: 'ยกเว้น', why: 'เพราะ', note: 'หมายเหตุ', ben: 'ได้สิทธิ', exc: 'ข้อยกเว้นใช้ไม่ได้เมื่อ' };
  const KIND_EDGE = { cond: 'REQUIRES', ded: 'SUBJECT_TO', excl: 'EXCLUDED_BY', why: 'NOT_COVERED_BECAUSE', note: 'ANNOTATED_BY', ben: 'ENTITLES', exc: 'HAS_EXCEPTION' };
  const KIND_COLOR = { cond: C.nodeCond, ded: C.nodeDed, excl: C.nodeExcl, why: C.nodeExcl, exc: C.nodeExc, note: C.nodeNote, ben: C.nodeBen };
  const META = D.meta || {};
  const SOURCE_NOTE = META.summary || 'เงื่อนไขกรมธรรม์ประกันภัยรถยนต์ของวิริยะประกันภัย';
  // general terms of a policy (payment, discounts, cancellation ...), per plan
  const PR = makePrompt(D);
  const TOPICS = D.topics || [], TERMS = D.terms || {};
  const topic = id => TOPICS.find(t => t.id === id);
  const termOf = (pid, tid) => (TERMS[pid] || {})[tid];
  const topicsFor = pid => TOPICS.filter(t => termOf(pid, t.id));
  // routing (route.js), text search (search.js) and retrieval (context.js) are DOM-free and shared with eval/*.mjs
  const RT = makeRouter(D), SX = makeSearch(D);
  const RL = makeRules(D), CX = makeContext(D, { router: RT, search: SX, rules: RL });
  // what the chat has established so far (car, plan, what happened, facts): fills in follow-up questions
  const ST = makeSituation(D, RL), CK = makeChecker(D, RL), NX = makeNext({ router: RT, situation: ST, context: CX });
  // short names of the documents, for a citation chip
  const DOC_SHORT = { T1: 'ประเภท 1', T2: 'ประเภท 2', T3: 'ประเภท 3', T5: '2+/3+', T4: 'ประเภท 4', T4C: 'ประเภท 4 รวม พ.ร.บ.', END: 'เอกสารแนบท้าย 46/2567', EV1: 'EV ประเภท 1', EV2: 'EV ประเภท 2', EV3: 'EV ประเภท 3', CMI: 'พ.ร.บ.' };
  // reverse index: clause -> where it is used in the graph
  const LINKS = CX.LINKS;
  const hitRank = {};

  const svgUri = s => 'data:image/svg+xml;utf8,' + encodeURIComponent(s);
  const ICON_CLAUSE = () => svgUri('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="40" viewBox="0 0 32 40"><path d="M2 2h20l8 8v28H2z" fill="' + C.surf + '" stroke="' + C.ev + '" stroke-width="2" stroke-linejoin="round"/><path d="M22 2v8h8" fill="none" stroke="' + C.ev + '" stroke-width="2" stroke-linejoin="round"/><path d="M7 17h18M7 22h18M7 27h18M7 32h11" stroke="#9AA3AF" stroke-width="2" stroke-linecap="round"/></svg>');
  const ICON_DOC = () => svgUri('<svg xmlns="http://www.w3.org/2000/svg" width="46" height="56" viewBox="0 0 46 56"><path d="M2 2h30l12 12v40H2z" fill="' + C.sheet + '" stroke="' + C.sheet + '" stroke-width="2" stroke-linejoin="round"/><path d="M32 2v12h12" fill="' + C.ev + '" stroke="' + C.sheet + '" stroke-width="2" stroke-linejoin="round"/><text x="22" y="38" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="' + C.surf + '">PDF</text></svg>');

  const plan = id => D.plans.find(p => p.id === id);
  const cov = id => D.coverages.find(c => c.id === id);
  const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  // UI icons: Lucide outlines (ISC licence), one 24-unit grid, 2-unit stroke, round caps; drawn at 16-18px
  const LUCIDE = {
    up: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    down: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    retry: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
    up_thumb: '<path d="M7 10v12"/><path class="fillable" d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
    down_thumb: '<path d="M17 14V2"/><path class="fillable" d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/>',
    pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    newchat: '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    unpin: '<path d="M12 17v5"/><path d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89"/><path d="m2 2 20 20"/><path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"/>',
    more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
    panelright: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
    expand: '<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>',
    collapse: '<path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="m14 10 7-7"/><path d="m3 21 7-7"/>',
    download: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
    quote: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
    chev: '<path d="m9 18 6-6-6-6"/>',
    chevdown: '<path d="m6 9 6 6 6-6"/>',
    chevup: '<path d="m18 15-6-6-6 6"/>',
    chevleft: '<path d="m15 18-6-6 6-6"/>',
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    ask: '<path d="m15 10 5 5-5 5"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>',
    chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    table: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/>',
    graph: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98"/><path d="m15.41 6.51-6.82 3.98"/>',
    details: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/>'
  };
  const icon = (name, size = 16, cls = '') => `<svg class="i${cls ? ' ' + cls : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${LUCIDE[name]}</svg>`;
  document.querySelectorAll('[data-i]').forEach(el => {
    const t = document.createElement('template');
    t.innerHTML = icon(el.dataset.i, +el.dataset.s || 16, el.className);
    el.replaceWith(t.content.firstChild);
  });
  const RAD = Math.PI / 180;
  const lerp = (a, b, t) => ({ x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) });
  const polar = (r, a) => ({ x: Math.round(r * Math.cos(a)), y: Math.round(r * Math.sin(a)) });
  const R_IN = 140, R1 = 285, R2 = 490, R3 = 700, R4 = 860;
  const baseAngle = cid => (-90 + D.coverages.findIndex(c => c.id === cid) * 45) * RAD;
  let ROT = 0;
  const covAngle = cid => baseAngle(cid) + ROT;
  function setRotation() {
    if (!state.drills.length) { ROT = 0; return; }
    const cs = [...new Set(state.drills.map(d => d[1]))].map(baseAngle);
    const mean = Math.atan2(cs.reduce((a, x) => a + Math.sin(x), 0), cs.reduce((a, x) => a + Math.cos(x), 0));
    ROT = -mean;
  }

  const state = { plans: ['p2p'], drills: [], focus: null, question: null, tech: false, topic: null, open: new Set() };
  let timers = [];
  let chatTrace = null, traceSeq = 0;
  const getQ = id => id === 'chat' ? chatTrace : D.questions.find(q => q.id === id);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- labels ----------
  const planLabel = p => 'ประเภท\n' + p.name.replace('ประเภท ', '');
  const covLabel = c => state.tech ? c.name + '\n' + c.tech : c.name;
  const detailLabel = id => { const d = D.details[id]; return state.tech ? d.tech + '\n' + d.name : d.name; };
  const clauseLabel = id => (state.tech ? 'Clause ' + id : refOf(id)) + (hitRank[id] ? '\nค้นเจออันดับ ' + hitRank[id] : '');
  const lab = (th, tech) => state.tech ? tech : th;

  // ---------- core elements ----------
  const els = [];
  D.plans.forEach(p => els.push({ group: 'nodes', data: { id: p.id, label: planLabel(p) }, position: { x: 0, y: 0 }, classes: 'plan' }));
  D.coverages.forEach(c => els.push({ group: 'nodes', data: { id: 'cv_' + c.id, label: covLabel(c) }, position: polar(R1, covAngle(c.id)), classes: 'cov' }));
  D.plans.forEach(p => D.coverages.forEach(c => {
    const s = D.grants[p.id][c.id].s;
    els.push({ group: 'edges', data: { id: 'g-' + p.id + '-' + c.id, source: p.id, target: 'cv_' + c.id, th: STATUS_EDGE[s], tech: s === 'N' ? 'NOT_COVERED' : 'GRANTS {' + s + '}' }, classes: 'grant g' + s });
  }));

  // ---------- style ----------
  const makeStyle = () => [
    { selector: 'node', style: { 'font-family': FONT, 'label': 'data(label)', 'text-wrap': 'wrap', 'text-max-width': 150, 'text-valign': 'bottom', 'text-halign': 'center', 'text-margin-y': 7, 'color': C.ink, 'font-size': 15, 'line-height': 1.3,
      'text-background-color': C.paper, 'text-background-opacity': 0.95, 'text-background-padding': 2, 'text-background-shape': 'round-rectangle',
      'border-width': 0, 'z-index-compare': 'manual', 'z-index': 10 } },
    { selector: 'node.plan', style: { 'shape': 'ellipse', 'width': 78, 'height': 78, 'background-color': C.plan, 'color': C.onPlan, 'text-valign': 'center', 'text-margin-y': 0, 'font-size': 15, 'font-weight': 600, 'text-background-opacity': 0, 'line-height': 1.15 } },
    { selector: 'node.plan.other', style: { 'width': 58, 'height': 58, 'background-color': C.surf, 'border-width': 2, 'border-color': C.ink, 'color': C.ink, 'font-size': 12.5 } },
    { selector: 'node.cov', style: { 'shape': 'ellipse', 'width': 46, 'height': 46, 'background-color': C.nodeCov, 'border-width': 3, 'border-color': C.surf } },
    { selector: 'node.cov.st-C', style: { 'background-color': C.cov } },
    { selector: 'node.cov.st-K', style: { 'background-color': C.cond } },
    { selector: 'node.cov.st-N', style: { 'background-color': C.no } },
    { selector: 'node.cov.drilled', style: { 'width': 56, 'height': 56, 'font-weight': 600 } },
    { selector: 'node.detail', style: { 'width': 42, 'height': 42, 'background-color': 'data(color)' } },
    { selector: 'node.k-cond', style: { 'shape': 'diamond', 'width': 50, 'height': 50 } },
    { selector: 'node.k-ded', style: { 'shape': 'hexagon', 'width': 46, 'height': 42 } },
    { selector: 'node.k-excl', style: { 'shape': 'octagon' } },
    { selector: 'node.k-why', style: { 'shape': 'octagon', 'background-color': C.surf, 'border-width': 4, 'border-color': C.nodeExcl } },
    { selector: 'node.k-exc', style: { 'shape': 'ellipse', 'width': 38, 'height': 38 } },
    { selector: 'node.k-note', style: { 'shape': 'ellipse', 'width': 36, 'height': 36 } },
    { selector: 'node.k-ben', style: { 'shape': 'round-rectangle', 'width': 46, 'height': 32 } },
    // collapsed group of details of one kind in a crowded coverage cell (click to open/close)
    { selector: 'node.grp', style: { 'shape': 'round-rectangle', 'width': 58, 'height': 30, 'background-color': 'data(color)', 'border-width': 3, 'border-color': C.surf, 'border-style': 'double', 'font-weight': 600 } },
    { selector: 'node.grp.open', style: { 'background-opacity': 0.4 } },
    // where the question entered the graph: the car, the event, a factor (who drove, how the car was used ...)
    { selector: 'node.entry', style: { 'shape': 'round-tag', 'width': 52, 'height': 34, 'background-color': 'data(color)', 'font-weight': 600, 'text-max-width': 170 } },
    { selector: 'node.topic', style: { 'shape': 'round-rectangle', 'width': 54, 'height': 38, 'background-color': C.nodeTopic, 'font-weight': 600, 'text-max-width': 190 } },
    { selector: 'node.clause', style: { 'shape': 'rectangle', 'width': 32, 'height': 40, 'background-opacity': 0, 'background-image': ICON_CLAUSE(), 'background-fit': 'contain', 'font-size': 14 } },
    { selector: 'node.doc', style: { 'shape': 'rectangle', 'width': 46, 'height': 56, 'background-opacity': 0, 'background-image': ICON_DOC(), 'background-fit': 'contain', 'font-weight': 500, 'text-max-width': 170 } },
    { selector: 'node.clause.hit', style: { 'underlay-color': C.nodeCond, 'underlay-opacity': 0.28, 'underlay-padding': 10, 'underlay-shape': 'ellipse', 'font-weight': 600 } },
    { selector: 'node.dim', style: { 'opacity': 0.3 } },
    { selector: 'node.faded', style: { 'opacity': 0.12 } },
    { selector: 'node.hl, node.sel', style: { 'opacity': 1, 'underlay-color': C.ink, 'underlay-opacity': 0.16, 'underlay-padding': 9, 'underlay-shape': 'ellipse' } },
    { selector: 'node.clause.hit.hl, node.clause.hit.sel', style: { 'underlay-color': C.nodeCond, 'underlay-opacity': 0.35 } },

    { selector: 'edge', style: { 'curve-style': 'bezier', 'width': 1.2, 'line-color': C.line, 'opacity': 0.16, 'target-arrow-shape': 'none', 'arrow-scale': 1.05,
      'font-family': FONT, 'font-size': 12.5, 'color': C.ink2, 'text-rotation': 'autorotate', 'text-background-color': C.surf, 'text-background-opacity': 0.95, 'text-background-padding': 2, 'text-background-shape': 'round-rectangle',
      'z-index-compare': 'manual', 'z-index': 2 } },
    { selector: 'edge.grant.on', style: { 'width': 2.6, 'opacity': 1, 'target-arrow-shape': 'triangle', 'label': 'data(lab)', 'z-index': 5 } },
    { selector: 'edge.grant.on.gC', style: { 'line-color': C.cov, 'target-arrow-color': C.cov } },
    { selector: 'edge.grant.on.gK', style: { 'line-color': C.cond, 'target-arrow-color': C.cond } },
    { selector: 'edge.grant.on.gN', style: { 'line-color': C.no, 'target-arrow-color': C.no, 'line-style': 'dashed', 'line-dash-pattern': [7, 5] } },
    { selector: 'edge.drill', style: { 'width': 1.8, 'opacity': 0.95, 'line-color': 'data(color)', 'target-arrow-color': 'data(color)', 'target-arrow-shape': 'triangle', 'label': 'data(lab)', 'z-index': 6 } },
    { selector: 'edge.exc', style: { 'width': 1.8, 'opacity': 0.95, 'line-color': C.nodeExc, 'target-arrow-color': C.nodeExc, 'target-arrow-shape': 'triangle', 'label': 'data(lab)', 'z-index': 6 } },
    { selector: 'edge.ev', style: { 'width': 1.6, 'opacity': 0.9, 'line-color': C.ev, 'target-arrow-color': C.ev, 'target-arrow-shape': 'triangle', 'line-style': 'dashed', 'line-dash-pattern': [2, 4], 'label': 'data(lab)', 'z-index': 6 } },
    { selector: 'edge.entry', style: { 'width': 2, 'opacity': 0.95, 'line-color': 'data(color)', 'target-arrow-color': 'data(color)', 'target-arrow-shape': 'triangle', 'label': 'data(lab)', 'z-index': 6 } },
    { selector: 'edge.part', style: { 'width': 1, 'opacity': 0.55, 'line-color': C.nodeNote, 'target-arrow-shape': 'triangle', 'target-arrow-color': C.nodeNote, 'arrow-scale': 0.8, 'z-index': 4 } },
    { selector: 'edge.part.techlab', style: { 'label': 'data(lab)' } },
    { selector: 'edge.dim', style: { 'opacity': 0.1, 'label': '' } },
    { selector: 'edge.faded', style: { 'opacity': 0.05, 'label': '' } },
    { selector: 'edge.hl, edge.selx', style: { 'opacity': 1, 'width': 3.4, 'z-index': 8, 'label': 'data(lab)' } },
    // answer trace: everything off the path recedes, the path is ink on white with numbered steps,
    // and the only colour left is the coverage status (node + the grant edge into it)
    { selector: 'node.faded', style: { 'opacity': 0.07, 'text-opacity': 0 } },
    { selector: 'edge.faded', style: { 'opacity': 0.03 } },
    { selector: 'node.qpath', style: { 'label': 'data(numlabel)', 'font-weight': 600, 'z-index': 10 } },
    { selector: 'node.qpath.entry', style: { 'color': C.ink } },
    { selector: 'node.qpath.detail, node.qpath.topic', style: { 'background-color': C.surf, 'border-width': 2.5, 'border-color': C.ink, 'color': C.ink } },
    { selector: 'node.qpath.clause.hit', style: { 'underlay-opacity': 0 } },
    { selector: 'node.qpath.pend', style: { 'opacity': 0.22 } },
    { selector: 'node.qpath.hl', style: { 'opacity': 1, 'underlay-opacity': 0 } },
    { selector: 'node.qpath.cur', style: { 'outline-width': 3, 'outline-color': C.ink, 'outline-offset': 5, 'outline-opacity': 1 } },
    { selector: 'edge.qpath.pend', style: { 'opacity': 0.15, 'label': '' } },
    { selector: 'edge.qpath.hl', style: { 'opacity': 1, 'width': 2.8, 'line-color': C.ink, 'target-arrow-color': C.ink, 'target-arrow-shape': 'triangle', 'label': 'data(lab)', 'z-index': 9 } },
    { selector: 'edge.qpath.hl.grant.gC', style: { 'line-color': C.cov, 'target-arrow-color': C.cov } },
    { selector: 'edge.qpath.hl.grant.gK', style: { 'line-color': C.cond, 'target-arrow-color': C.cond } },
    { selector: 'edge.qpath.hl.grant.gN', style: { 'line-color': C.no, 'target-arrow-color': C.no } }
  ];

  const cy = cytoscape({
    container: document.getElementById('cy'), elements: els, style: makeStyle(), layout: { name: 'preset' },
    boxSelectionEnabled: false, autounselectify: true, minZoom: 0.25, maxZoom: 2.2
  });

  // another theme: every node colour is swapped for the same colour of the other set
  const themeSeg = document.querySelectorAll('#themeSeg input');
  const showTheme = () => themeSeg.forEach(i => { i.checked = i.value === THEME.get(); });
  addEventListener('themechange', () => {
    const old = { ...C }, nodeColours = Object.keys(old).filter(k => k.startsWith('node'));
    const swap = hex => { const k = nodeColours.find(x => old[x] === hex); return k ? C[k] : hex; };
    Object.assign(C, THEME.dark() ? DARK : LIGHT);
    Object.keys(KIND_COLOR).forEach(k => { KIND_COLOR[k] = swap(KIND_COLOR[k]); });
    cy.elements().forEach(e => { if (e.data('color')) e.data('color', swap(e.data('color'))); });
    cy.style(makeStyle());
    showTheme();
  });
  themeSeg.forEach(i => i.addEventListener('change', () => THEME.set(i.value)));
  showTheme();

  // ---------- layout ----------
  function corePositions() {
    const pos = {};
    const center = state.plans[0];
    pos[center] = { x: 0, y: 0 };
    const extra = state.plans.slice(1);
    const near = state.drills.length ? covAngle(state.drills[0][1]) - 55 * RAD : 0;
    extra.forEach(id => { pos[id] = polar(R_IN, near); });
    // between-coverage angles, so plan nodes sit clear of the center plan's edges
    const slots = [-67.5, 22.5, 112.5, 202.5, 157.5, -22.5, 67.5, 247.5].map(a => a * RAD + ROT).filter(a => !extra.length || Math.abs(Math.atan2(Math.sin(a - near), Math.cos(a - near))) > 40 * RAD);
    D.plans.filter(p => p.id !== center && !extra.includes(p.id)).forEach((p, i) => { pos[p.id] = polar(i < slots.length ? R_IN : R_IN + 50, i < slots.length ? slots[i] : (i * 90 + 45) * RAD); });
    D.coverages.forEach(c => { pos['cv_' + c.id] = polar(R1, covAngle(c.id)); });
    return pos;
  }

  function orderDetails(ids) {
    const out = [];
    ids.filter(id => !(D.details[id].exceptionOf && ids.includes(D.details[id].exceptionOf))).forEach(id => {
      out.push(id);
      ids.filter(x => D.details[x].exceptionOf === id).forEach(x => out.push(x));
    });
    return out;
  }

  // documents sit on the outer ring, at the mean angle of their clauses
  function placeDocs(placedCl, clAngle, add, target, deep) {
    const byDoc = {};
    [...placedCl].forEach(k => { (byDoc[D.clauses[k].doc] = byDoc[D.clauses[k].doc] || []).push(k); });
    Object.entries(byDoc).forEach(([doc, ks]) => {
      const a = ks.reduce((s, k) => s + clAngle[k], 0) / ks.length;
      target['doc_' + doc] = polar(R4 + (deep ? 120 : 0), a);
      add.push({ group: 'nodes', data: { id: 'doc_' + doc, label: D.docs[doc].title, doc }, position: polar(R1, a), classes: 'doc' });
      ks.forEach(k => add.push({ group: 'edges', data: { id: 'pt-' + k, source: 'k_' + k, target: 'doc_' + doc, th: '', tech: 'PART_OF' }, classes: 'part' }));
    });
  }
  // many nodes on one ring would overlap: past a count, alternate between two rings
  const ring = (n, limit, r, wide, narrow, i, gap) => ({ r: n > limit && i % 2 ? r + gap : r, step: (n > limit ? narrow : wide) / r });
  const TOPIC_ANGLE = 22.5 * RAD;     // between two coverage spokes
  function buildTopic(target) {
    const { plan: pid, id } = state.topic, x = termOf(pid, id), add = [], placedCl = new Set(), clAngle = {};
    const th = TOPIC_ANGLE + ROT, tid = 'tp_' + id;
    target[tid] = polar(R2 - 110, th);
    add.push({ group: 'nodes', data: { id: tid, label: topic(id).name }, position: polar(R_IN, th), classes: 'topic' });
    add.push({ group: 'edges', data: { id: 'pt-' + pid + '-' + id, source: pid, target: tid, color: C.nodeTopic, th: 'เงื่อนไขทั่วไป', tech: 'HAS_TERM' }, classes: 'drill' });
    const n = x.clauses.length;
    x.clauses.forEach((k, i) => {
      const { r, step } = ring(n, 8, R3, 150, 92, i, 120);
      clAngle[k] = th + (i - (n - 1) / 2) * step;
      placedCl.add(k);
      target['k_' + k] = polar(r, clAngle[k]);
      add.push({ group: 'nodes', data: { id: 'k_' + k, label: clauseLabel(k) }, position: polar(R2 - 110, th), classes: 'clause' + (hitRank[k] ? ' hit' : '') });
      add.push({ group: 'edges', data: { id: 'ev-' + id + '-' + k, source: tid, target: 'k_' + k, th: 'อ้างอิง', tech: 'EVIDENCED_BY' }, classes: 'ev' });
    });
    placeDocs(placedCl, clAngle, add, target, n > 8);
    add.forEach(a => { if (a.group === 'edges') a.data.lab = lab(a.data.th, a.data.tech); });
    cy.add(add);
    return target;
  }

  // room a node and the label under it take up, estimated from the text (Thai vowels and tone marks add no width)
  function roomOf(p, label, half) {
    const lines = String(label).split('\n').map(l => l.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length * 8.6 + 20);
    const w = Math.max(half, Math.min(170, Math.max(...lines)) / 2), h = lines.reduce((n, x) => n + Math.ceil(x / 170), 0) * 21;
    return { x1: p.x - w, x2: p.x + w, y1: p.y - half, y2: p.y + half + 8 + h };
  }
  const meets = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
  // the nearest place to (r, angle) where a node with this label touches none of the taken rooms
  function freeSpot(r, angle, label, taken) {
    const tries = [];
    for (let i = -9; i <= 9; i++) [0, -45, 45, -90, 90].forEach(dr => tries.push([Math.abs(i) * 0.08 * r + Math.abs(dr) + (i < 0 ? 1 : 0), r + dr, angle + i * 0.08]));
    const spot = tries.sort((a, b) => a[0] - b[0]).find(([, r1, a]) => { const box = roomOf(polar(r1, a), label, 27); return !taken.some(t => meets(box, t)); });
    return spot ? polar(spot[1], spot[2]) : polar(r, angle);
  }

  // returns map id -> target position for drill nodes
  function buildDrill() {
    cy.remove('.detail, .clause, .doc, .drill, .ev, .exc, .part, .topic, .grp, .entry');
    const target = {};
    if (!state.drills.length) return state.topic && !state.question ? buildTopic(target) : target;
    const add = [], placedDet = new Set(), placedCl = new Set(), clAngle = {};
    let deep = false;
    const byCov = {};
    state.drills.forEach(([p, c]) => { (byCov[c] = byCov[c] || []).push(p); });
    Object.entries(byCov).forEach(([c, plans]) => {
      const th = covAngle(c), from = polar(R1, th);
      let dets = [], prim = [];
      plans.forEach(p => { const g = D.grants[p][c]; g.details.forEach(d => { if (!dets.includes(d)) dets.push(d); }); g.clauses.forEach(k => { if (!prim.includes(k)) prim.push(k); }); });
      const allow = state.question ? new Set(getQ(state.question).paths.flat()) : null;
      if (allow) { dets = dets.filter(d => allow.has(d)); prim = prim.filter(k => allow.has(k)); }
      dets = orderDetails(dets).filter(d => !placedDet.has(d));
      // crowded cell (and no answer trace): fold each kind into one group node; why-not reasons and small kinds stay out
      const kindOf = id => { const d = D.details[id]; return d.exceptionOf && dets.includes(d.exceptionOf) ? D.details[d.exceptionOf].kind : d.kind; };
      const counts = {}; dets.forEach(id => { counts[kindOf(id)] = (counts[kindOf(id)] || 0) + 1; });
      const folds = k => !allow && dets.length > GROUP_AT && k !== 'why' && counts[k] >= 3;
      const slots = [], grpOf = {};
      dets.forEach(id => {
        const k = kindOf(id);
        if (!folds(k)) { slots.push({ id }); return; }
        const gk = c + '|' + k;
        if (!slots.some(x => x.grp === gk)) slots.push({ grp: gk, kind: k, n: counts[k] });
        if (state.open.has(gk)) { slots.push({ id }); grpOf[id] = gk; }
      });
      dets = slots.filter(x => x.id).map(x => x.id);
      slots.forEach((x, i) => {
        const { r, step } = ring(slots.length, 7, R2, 155, 92, i, 105);
        const pos = polar(r, th + (i - (slots.length - 1) / 2) * step);
        if (x.grp) {
          const gid = 'grp_' + x.grp.replace('|', '_'), open = state.open.has(x.grp);
          target[gid] = pos;
          add.push({ group: 'nodes', data: { id: gid, gkey: x.grp, label: KIND[x.kind] + ' ' + x.n + ' ข้อ\n' + (open ? '(คลิกเพื่อยุบ)' : '(คลิกเพื่อดู)'), color: KIND_COLOR[x.kind] },
            position: lerp(from, pos, 0.3), classes: 'grp k-' + x.kind + (open ? ' open' : '') });
          add.push({ group: 'edges', data: { id: 'dg-' + gid, source: 'cv_' + c, target: gid, color: KIND_COLOR[x.kind], th: KIND_EDGE_TH[x.kind] || '', tech: KIND_EDGE[x.kind] || 'GROUP' }, classes: 'drill' });
          return;
        }
        const d = D.details[x.id];
        placedDet.add(x.id);
        target['d_' + x.id] = pos;
        add.push({ group: 'nodes', data: { id: 'd_' + x.id, label: detailLabel(x.id), color: KIND_COLOR[d.kind] }, position: lerp(from, pos, 0.3), classes: 'detail k-' + d.kind });
      });
      const cls = [];
      prim.forEach(k => { if (!cls.includes(k)) cls.push(k); });
      dets.forEach(id => D.details[id].clauses.forEach(k => { if (!cls.includes(k) && (!allow || allow.has(k))) cls.push(k); }));
      const newCls = cls.filter(k => !placedCl.has(k));
      if (newCls.length > 8) deep = true;
      newCls.forEach((k, i) => {
        placedCl.add(k);
        const { r, step } = ring(newCls.length, 8, R3, 150, 92, i, 120);
        const a = th + (i - (newCls.length - 1) / 2) * step;
        clAngle[k] = a;
        target['k_' + k] = polar(r, a);
        add.push({ group: 'nodes', data: { id: 'k_' + k, label: clauseLabel(k) }, position: lerp(from, target['k_' + k], 0.3), classes: 'clause' + (hitRank[k] ? ' hit' : '') });
      });
      // edges
      dets.forEach(id => {
        const d = D.details[id];
        if (d.exceptionOf && dets.includes(d.exceptionOf)) {
          add.push({ group: 'edges', data: { id: 'x-' + id, source: 'd_' + d.exceptionOf, target: 'd_' + id, th: 'ใช้ไม่ได้เมื่อ', tech: 'HAS_EXCEPTION' }, classes: 'exc' });
        } else if (grpOf[id]) {
          const gid = 'grp_' + grpOf[id].replace('|', '_');
          add.push({ group: 'edges', data: { id: 'dr-' + c + '-' + id, source: gid, target: 'd_' + id, color: KIND_COLOR[d.kind], th: KIND_EDGE_TH[d.kind], tech: KIND_EDGE[d.kind] }, classes: 'drill' });
        } else {
          add.push({ group: 'edges', data: { id: 'dr-' + c + '-' + id, source: 'cv_' + c, target: 'd_' + id, color: KIND_COLOR[d.kind], th: KIND_EDGE_TH[d.kind], tech: KIND_EDGE[d.kind] }, classes: 'drill' });
        }
        d.clauses.filter(k => placedCl.has(k)).forEach(k => add.push({ group: 'edges', data: { id: 'ev-' + id + '-' + k, source: 'd_' + id, target: 'k_' + k, th: 'อ้างอิง', tech: 'EVIDENCED_BY' }, classes: 'ev' }));
      });
      prim.forEach(k => add.push({ group: 'edges', data: { id: 'ev-' + c + '-' + k, source: 'cv_' + c, target: 'k_' + k, th: 'อ้างอิง', tech: 'EVIDENCED_BY' }, classes: 'ev' }));
    });
    if (state.question) {
      const q = getQ(state.question), placedE = new Set(), back = covAngle(state.drills[0][1]) + Math.PI;
      let ei = 0;
      const core = corePositions(), onPath = new Set((q.paths || []).flat().map(x => graphId(String(x))));
      const taken = [...Object.entries(core).filter(([id]) => onPath.has(id)).map(([id, p]) => roomOf(p, cy.getElementById(id).data('label'), 36)),
        ...add.filter(a => a.group === 'nodes').map(a => roomOf(target[a.data.id], a.data.label, 25))];
      (q.paths || []).forEach(path => {
        const eid = String(path[0]);
        if (!eid.startsWith('en:') || path.length < 2) return;
        const gid = graphId(eid), next = path[1], tgt = graphId(next), type = ENTRY[eid.split(':')[1]];
        if (!placedE.has(eid)) {
          placedE.add(eid);
          let r, a;
          if (plan(next)) { r = R_IN + 40; a = back + (ei - 0.5) * 0.45; }
          else if (cov(next)) { r = (R_IN + R1) / 2 + 30; a = covAngle(next) + 0.42 + 0.2 * ei; }
          else { const t = target[tgt] || { x: 1, y: 0 }; r = (R1 + R2) / 2 + 20; a = Math.atan2(t.y, t.x) + 0.3 + 0.12 * ei; }
          const label = nodeName(eid), pos = freeSpot(r, a, label, taken);
          ei++;
          target[gid] = pos;
          taken.push(roomOf(pos, label, 27));
          add.push({ group: 'nodes', data: { id: gid, label, color: type.color }, position: pos, classes: 'entry' });
        }
        add.push({ group: 'edges', data: { id: 'en-' + gid + '-' + tgt, source: gid, target: tgt, color: type.color, th: type.th, tech: type.tech }, classes: 'entry' });
      });
    }
    placeDocs(placedCl, clAngle, add, target, deep);
    add.forEach(a => { if (a.group === 'edges') a.data.lab = lab(a.data.th, a.data.tech); });
    cy.add(add);
    return target;
  }
  const GROUP_AT = 7;   // a coverage cell with more details than this folds them by kind

  let tweenId = 0;
  function tweenTo(pos, dur, done) {
    const id = ++tweenId;
    const nodes = cy.nodes().filter(n => pos[n.id()]);
    const from = {};
    nodes.forEach(n => { const p = n.position(); from[n.id()] = { x: p.x, y: p.y }; });
    const finish = () => { if (id === tweenId && done) done(); };
    if (reduceMotion || !dur) { cy.batch(() => nodes.forEach(n => n.position({ x: pos[n.id()].x, y: pos[n.id()].y }))); finish(); return; }
    const t0 = performance.now();
    const step = now => {
      if (id !== tweenId) return;
      const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 3);
      cy.batch(() => nodes.forEach(n => {
        if (n.removed()) return;
        const a = from[n.id()], b = pos[n.id()];
        n.position({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e });
      }));
      if (t < 1) requestAnimationFrame(step); else finish();
    };
    requestAnimationFrame(step);
  }
  function moveTo(pos, animate) {
    Object.entries(pos).forEach(([id, p]) => {
      const n = cy.getElementById(id);
      if (!n.length) return;
      if (animate && !reduceMotion) n.animate({ position: p }, { duration: 420, easing: 'ease-out-cubic' });
      else n.position(p);
    });
  }
  function fitTo(eles, animate, maxZ) {
    if (!eles || !eles.length) eles = cy.nodes();
    const bb = eles.boundingBox({ includeLabels: true, includeOverlays: false });
    // a phone has no width to spare for a margin
    const W = cy.width(), Hh = cy.height(), pad = W < 600 ? 24 : 70;
    const into = h => {   // h = height of the part of the view to use, from the top
      const z = Math.max(cy.minZoom(), Math.min((W - 2 * pad) / Math.max(bb.w, 1), (h - 2 * pad) / Math.max(bb.h, 1), maxZ || 1.2));
      return { z, pan: { x: W / 2 - z * (bb.x1 + bb.w / 2), y: h / 2 - z * (bb.y1 + bb.h / 2) } };
    };
    let { z, pan } = into(Hh);
    // the note at the bottom left explains the route: keep the route clear of it
    const note = document.getElementById('traceKey'), top = note.offsetTop, right = note.offsetLeft + note.offsetWidth;
    if (note.offsetHeight && top > 260 && eles.nodes().some(n => { const b = n.boundingBox({ includeLabels: true, includeOverlays: false }); return b.x1 * z + pan.x < right && b.y2 * z + pan.y > top; }))
      ({ z, pan } = into(top + pad / 2));
    cy.stop(true, false);
    if (animate && !reduceMotion) cy.animate({ zoom: z, pan }, { duration: 380, easing: 'ease-out-cubic' });
    else { cy.zoom(z); cy.pan(pan); }
  }
  function focusEles() {
    if (state.question) return cy.elements('.qpath').nodes();
    if (state.drills.length || state.topic) return cy.nodes().not('.dim').not('.other');
    return cy.nodes();
  }
  function fitView(animate) { fitTo(focusEles(), animate); }

  // ---------- apply state ----------
  let lastLayoutKey = '', currentLayout = null;
  function applyGraph(opts) {
    opts = opts || {};
    // a general-terms view belongs to one plan with nothing drilled; anything else ends it
    if (state.topic && (state.drills.length || state.question || state.topic.plan !== state.plans[0])) state.topic = null;
    // a detail picked from the panel must be on screen: open its group
    const fid = state.focus && (state.focus.type === 'detail' ? state.focus.id : state.focus.from);
    if (fid && D.details[fid]) state.drills.forEach(([p, c]) => {
      const ds = D.grants[p][c].details, d = D.details[fid];
      if (ds.includes(fid)) state.open.add(c + '|' + (d.exceptionOf && ds.includes(d.exceptionOf) ? D.details[d.exceptionOf].kind : d.kind));
    });
    const key = (state.question || '') + ':' + traceSeq + '|' + state.plans.join(',') + '|' + state.drills.map(d => d.join(':')).join(',')
      + '|' + (state.topic ? state.topic.id : '') + '|' + [...state.open].sort().join(',');
    const relayout = key !== lastLayoutKey || opts.force;
    lastLayoutKey = key;
    let target = {};
    cy.batch(() => {
      if (relayout) { setRotation(); target = buildDrill(); }
      const center = state.plans[0];
      const drilled = state.drills.map(d => d[1]);
      cy.nodes('.plan').forEach(n => {
        n.toggleClass('other', n.id() !== center && !state.plans.includes(n.id()));
        n.toggleClass('dim', !state.plans.includes(n.id()) && drilled.length > 0);
      });
      cy.nodes('.cov').forEach(n => {
        const c = n.id().slice(3);
        n.removeClass('st-C st-K st-N drilled dim');
        n.addClass('st-' + D.grants[center][c].s);
        n.data('label', covLabel(cov(c)));
        if (drilled.length) n.addClass(drilled.includes(c) ? 'drilled' : 'dim');
        else if (state.topic) n.addClass('dim');
      });
      cy.edges('.grant').forEach(e => {
        const on = state.plans.includes(e.source().id());
        e.toggleClass('on', on);
        e.toggleClass('dim', on && ((drilled.length > 0 && !drilled.includes(e.target().id().slice(3))) || !!state.topic));
        e.data('lab', lab(e.data('th'), e.data('tech')));
      });
      cy.edges('.part').toggleClass('techlab', state.tech);
      cy.elements().removeClass('faded hl sel selx pend cur');
      if (!state.question) { cy.elements().removeClass('qpath'); viewGraph.classList.remove('tracing'); }
      if (state.focus) {
        const n = cy.getElementById(state.focus.type === 'detail' ? 'd_' + state.focus.id : 'k_' + state.focus.id);
        n.addClass('sel'); n.connectedEdges().addClass('selx');
      }
    });
    if (relayout) {
      const pos = Object.assign(corePositions(), target);
      cy.stop(true, false);
      tweenTo(pos, 420, () => fitView(true));
    }
  }

  // ---------- question trace ----------
  const ENTRY = {
    veh: { color: C.nodeVehicle, th: 'ใช้เงื่อนไข', tech: 'USES_WORDING' },
    evt: { color: C.nodeEvent, th: 'จัดเป็น', tech: 'MAPS_TO' },
    fac: { color: C.nodeFactor, th: 'เกี่ยวกับ', tech: 'APPLIES' }
  };
  const VEH_ALL = D.vehicles ? [...D.vehicles.models, ...D.vehicles.brands] : [];
  const entryName = id => {
    const [, t, x] = id.split(':');
    const n = t === 'veh' ? VEH_ALL.find(v => v.id === x) : t === 'evt' ? (D.events || []).find(v => v.id === x) : (D.factors || []).find(v => v.id === x);
    return n ? n.name : x;
  };
  const graphId = id => String(id).startsWith('en:') ? 'en_' + id.slice(3).replace(':', '_') : plan(id) ? id : cov(id) ? 'cv_' + id : D.details[id] ? 'd_' + id : 'k_' + id;
  const nodeName = id => String(id).startsWith('en:') ? entryName(id) : plan(id) ? plan(id).name : cov(id) ? cov(id).name : D.details[id] ? D.details[id].name : refOf(id);
  const stepMark = n => n <= 20 ? String.fromCharCode(0x245F + n) : '(' + n + ')';
  function pathOrder(paths) {
    const order = new Map();
    paths.forEach(p => p.forEach(id => { if (!order.has(id)) order.set(id, order.size + 1); }));
    return order;
  }
  // the same numbered path, written out for the chat trace
  function pathListHtml(paths) {
    const order = pathOrder(paths);
    return '<ol class="gpath">' + paths.map(p => '<li>' + p.map(id =>
      `<span class="gstep"><span class="gn" aria-hidden="true">${order.get(id)}</span>${esc(nodeName(id))}</span>`).join('<span class="arr" aria-hidden="true">→</span>') + '</li>').join('') + '</ol>';
  }
  function runQuestion(q) {
    timers.forEach(clearTimeout); timers = [];
    state.question = q.id; state.focus = null;
    state.plans = [...new Set(q.grants.map(g => g[0]))];
    state.drills = q.grants.map(g => g.slice());
    showView('graph');
    // on a phone the path is drawn off screen: a dot on the map tab says there is something new to see
    if (isMobile() && screen !== 'graph') mnavDot.hidden = false;
    applyGraph({ force: true });
    renderPanel();
    const seq = [];
    q.paths.forEach(path => {
      const ids = path.map(graphId);
      ids.forEach((id, i) => {
        const n = cy.getElementById(id);
        if (i > 0) seq.push(n.edgesWith(cy.getElementById(ids[i - 1])));
        seq.push(n);
      });
    });
    const pathEls = seq.reduce((acc, x) => acc.union(x), cy.collection());
    cy.elements().removeClass('qpath pend cur'); pathEls.addClass('qpath pend');
    cy.elements().not(pathEls).addClass('faded');
    // number each node by first appearance; the chat trace uses the same numbers
    pathOrder(q.paths).forEach((n, raw) => {
      const el = cy.getElementById(graphId(raw));
      el.data('num', n); el.data('numlabel', stepMark(n) + el.data('label'));
    });
    viewGraph.classList.add('tracing');
    if (reduceMotion) fitView(false);
    const reveal = el => {
      el.removeClass('pend').addClass('hl');
      if (el.isNode()) { cy.nodes('.cur').removeClass('cur'); el.addClass('cur'); }
    };
    seq.forEach((el, i) => {
      if (reduceMotion) { reveal(el); return; }
      timers.push(setTimeout(() => reveal(el), 950 + i * 200));
    });
    // the ring marks the step being drawn; once the whole path is in, it goes away
    if (reduceMotion) cy.nodes('.cur').removeClass('cur');
    else timers.push(setTimeout(() => cy.nodes('.cur').removeClass('cur'), 950 + seq.length * 200 + 700));
  }

  // ---------- panel ----------
  const ctx = document.getElementById('ctx');
  const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function markText(text, phrases, from, to) {
    const ranges = [];
    (phrases || []).forEach(ph => {
      const re = new RegExp(ph.replace(/\s+/g, '').split('').map(escRe).join('\\s*'), 'g');
      let m; while ((m = re.exec(text))) { ranges.push([m.index, m.index + m[0].length]); if (!m[0].length) break; }
    });
    ranges.sort((a, b) => a[0] - b[0]);
    from = from || 0; to = to == null ? text.length : to;
    let out = '', pos = from;
    ranges.forEach(([a, b]) => {
      if (b <= pos || a >= to) return;
      a = Math.max(a, pos); b = Math.min(b, to);
      out += esc(text.slice(pos, a)) + '<mark>' + esc(text.slice(a, b)) + '</mark>'; pos = b;
    });
    return out + esc(text.slice(pos, to));
  }
  // "เกินกว่า 3 ปี แต่ไม่เกิน 4 ปี | 70" is a row of a table in the policy: shown as one, with the row the answer used marked
  function rich(text, hl, nums = []) {
    const cells = l => l.split('|').map(x => x.trim()).filter(Boolean);
    const isUsed = r => r.length > 1 && nums.includes(r[r.length - 1]);
    const lines = text.split('\n').map(l => ({ l, r: cells(l) })), used = lines.some(x => isUsed(x.r));
    const blocks = [];   // runs of table rows and runs of plain lines
    lines.forEach(x => { const table = x.r.length > 1, last = blocks[blocks.length - 1];
      if (last && last.table === table) last.lines.push(x); else blocks.push({ table, lines: [x] }); });
    return blocks.map(b => b.table
      ? '<table class="qt"><tbody>' + b.lines.map(({ r }) => `<tr${isUsed(r) ? ' class="on"' : ''}>${r.map(x => `<td>${esc(x)}</td>`).join('')}</tr>`).join('') + '</tbody></table>'
      : markText(b.lines.map(x => x.l).join('\n'), used ? [] : hl)).join('');
  }
  // Thai has no space between words: move a cut to where a word ends. dir 1 = forward, -1 = back
  const thaiWords = window.Intl && Intl.Segmenter ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
  function wordEdge(t, i, dir) {
    if (i <= 0 || i >= t.length) return i;
    const from = Math.max(0, i - 40), part = t.slice(from, i + 40);
    const starts = thaiWords ? [...thaiWords.segment(part)].map(x => x.index) : [...part.matchAll(/ /g)].map(m => m.index + 1);
    const ok = starts.map(x => from + x).filter(x => dir > 0 ? x >= i : x <= i);
    return ok.length ? (dir > 0 ? ok[0] : ok[ok.length - 1]) : i;
  }
  function snippet(c) {
    const t = c.text, ph = (c.hl || [])[0];
    let at = 0;
    if (ph) { const m = new RegExp(ph.replace(/\s+/g, '').split('').map(escRe).join('\\s*')).exec(t); if (m) at = m.index; }
    const from = wordEdge(t, Math.max(0, at - 120), 1), to = wordEdge(t, Math.min(t.length, at + 260), -1);
    return (from > 0 ? '…' : '') + markText(t, c.hl, from, to) + (to < t.length ? '…' : '');
  }
  const PARTS = {};
  Object.keys(D.clauses).forEach(k => { const m = /^(.*)_p(\d+)$/.exec(k); if (m) (PARTS[m[1]] = PARTS[m[1]] || [])[m[2] - 1] = k; });
  const baseOf = k => k.replace(/_p\d+$/, ''), partsOf = k => PARTS[baseOf(k)] || [k];
  const refOf = k => D.clauses[k].ref.replace(/\s*\(ส่วนที่ \d+\/\d+\)/, '');
  const shortRef = k => refOf(k).replace(/หมวดที่ /g, 'หมวด ');
  // documents added later (laws, registrar orders) bring their own label in sources.json "short"
  const docShort = doc => DOC_SHORT[doc] || D.docs[doc].short || doc;
  // the original PDF page behind a clause (pdfview.js); the clauses to switch between name their document when there are several
  const PV = makePdfView(D, PLACES, { esc, partsOf,
    icons: { left: icon('chevleft', 18), right: icon('chev', 15), up: icon('chevup', 18), down: icon('chevdown', 18), minus: icon('minus', 18), plus: icon('plus', 18), ext: icon('external'), x: icon('x', 18) },
    label: (k, all) => (new Set(all.map(x => D.clauses[x].doc)).size > 1 ? docShort(D.clauses[k].doc) + ' · ' : '') + shortRef(k) });
  function citeCard(k, full) {
    const c = D.clauses[k], doc = D.docs[c.doc];
    return `<div class="cite">
      <div class="cite-src"><b>${esc(doc.title)}</b><span>${esc(refOf(k))}, หน้า ${esc(c.page)}</span></div>
      ${full ? `<blockquote class="full">${rich(c.text, c.hl)}</blockquote>` : `<blockquote>${snippet(c)}</blockquote>`}
      ${c.plain ? `<p class="plain">${esc(c.plain)}</p>` : ''}
      <div class="tech">Clause ${esc(k)}, doc ${esc(c.doc)}, ${c.text.length} ตัวอักษร</div>
      ${full ? '' : `<button type="button" class="linkbtn" data-clause="${k}">อ่านข้อนี้ทั้งข้อ</button>`}
      ${full ? '' : PV.row(k)}
    </div>`;
  }
  function crumbs() {
    const parts = [];
    if (state.question && state.focus) parts.push(`<button data-go="question">คำตอบ</button>`);
    if (!state.question && state.plans.length === 1) parts.push(`<button data-go="plan">${esc(plan(state.plans[0]).name)}</button>`);
    if (!state.question && state.drills.length === 1) parts.push(`<button data-go="grant">${esc(cov(state.drills[0][1]).name)}</button>`);
    if (!state.question && state.topic) parts.push(`<button data-go="topic">${esc(topic(state.topic.id).name)}</button>`);
    if (state.focus && state.focus.type === 'detail') parts.push(`<button data-go="detail">${esc(D.details[state.focus.id].name)}</button>`);
    if (state.focus && state.focus.type === 'clause') {
      if (state.focus.from) parts.push(`<button data-go="from">${esc(D.details[state.focus.from].name)}</button>`);
      parts.push(`<span>${esc(refOf(state.focus.id))}</span>`);
    }
    return parts.length > 1 ? `<nav class="crumbs" aria-label="ตำแหน่งปัจจุบัน">${parts.join('<span class="sep">/</span>')}</nav>` : '';
  }
  function bindCrumbs() {
    ctx.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => {
      const go = b.dataset.go;
      if (go === 'question') { state.focus = null; cy.$('.sel').removeClass('sel'); renderPanel(); return; }
      if (go === 'plan') { state.drills = []; state.focus = null; state.topic = null; }
      if (go === 'grant' || go === 'topic') state.focus = null;
      if (go === 'detail') state.focus = { type: 'detail', id: state.focus.id };
      if (go === 'from') state.focus = { type: 'detail', id: state.focus.from };
      applyGraph(); renderPanel();
    }));
    ctx.querySelectorAll('[data-cov]').forEach(b => b.addEventListener('click', () => openGrant(state.plans[0], b.dataset.cov)));
    ctx.querySelectorAll('[data-plan]').forEach(b => b.addEventListener('click', () => {
      const c = state.drills.length === 1 ? state.drills[0][1] : null;
      state.plans = [b.dataset.plan]; state.focus = null; state.question = null;
      state.drills = c ? [[b.dataset.plan, c]] : [];
      applyGraph(); renderPanel();
    }));
    ctx.querySelectorAll('[data-detail]').forEach(b => b.addEventListener('click', () => { state.focus = { type: 'detail', id: b.dataset.detail }; state.question = null; applyGraph(); renderPanel(); }));
    ctx.querySelectorAll('[data-plan-cov]').forEach(b => b.addEventListener('click', () => { const [p, c] = b.dataset.planCov.split('|'); openGrant(p, c); }));
    ctx.querySelectorAll('[data-topic]').forEach(b => b.addEventListener('click', () => openTopic(state.plans[0], b.dataset.topic)));
    ctx.querySelectorAll('[data-plan-topic]').forEach(b => b.addEventListener('click', () => { const [p, t] = b.dataset.planTopic.split('|'); openTopic(p, t); }));
    ctx.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
    ctx.querySelectorAll('[data-clause]').forEach(b => b.addEventListener('click', () => {
      state.focus = { type: 'clause', id: b.dataset.clause, from: state.focus && state.focus.type === 'detail' ? state.focus.id : null };
      cy.$('.sel').removeClass('sel'); cy.getElementById('k_' + b.dataset.clause).addClass('sel'); renderPanel();
    }));
  }

  function planPanel(pid) {
    const p = plan(pid), g = D.grants[pid];
    const n = { C: 0, K: 0, N: 0 }; Object.values(g).forEach(x => n[x.s]++);
    const doc = D.docs[p.doc];
    return `
      <h3>${esc(p.name)}</h3>
      <p class="meta">${esc(p.sub)}</p>
      <div class="tech">${esc(p.tech)}</div>
      <p>${esc(p.desc || '')}</p>
      <p class="tally">จาก ${D.coverages.length} เรื่อง: <span class="pill C">คุ้มครอง ${n.C}</span> <span class="pill K">มีเงื่อนไข ${n.K}</span> <span class="pill N">ไม่คุ้มครอง ${n.N}</span></p>
      <div class="sec"><h4>คลิกเพื่อดูเงื่อนไขของแต่ละเรื่อง</h4><div class="rows">
        ${D.coverages.map(c => `<button class="row" type="button" data-cov="${c.id}"><span class="dot ${g[c.id].s}"></span><span>${esc(c.name)}<span class="k">${STATUS[g[c.id].s]}</span></span></button>`).join('')}
      </div></div>
      ${topicsFor(pid).length ? `<div class="sec"><h4>เงื่อนไขทั่วไปของกรมธรรม์</h4><div class="rows">
        ${topicsFor(pid).map(t => `<button class="row" type="button" data-topic="${t.id}"><span class="dot kd-gen"></span><span>${esc(t.name)}</span></button>`).join('')}
      </div></div>` : ''}
      <div class="sec"><h4>เอกสารที่ใช้</h4>
        <div class="cite"><div class="cite-src"><b>${esc(doc.title)}</b><span>${doc.pages} หน้า, มีผล ${esc(doc.effective)}</span></div><span class="file">${esc(doc.file)}</span></div>
      </div>
      ${aboutBlock()}`;
  }
  function aboutBlock() {
    const n = Object.keys(D.clauses).length;
    return `<div class="sec"><h4>เกี่ยวกับข้อมูลชุดนี้</h4>
      <div class="note">${esc(SOURCE_NOTE)} ตัดเป็น ${n} ช่วงข้อความตามหมวดและข้อ ใช้ทั้งเป็นหลักฐานในกราฟและเป็นคลังสำหรับค้นข้อความ</div>
      <div class="note">ข้อความดึงจาก PDF อัตโนมัติ ซ่อมอักษรไทยที่เพี้ยนด้วยกฎ และแยกหมวด/ข้อตามเลขข้อ ความสัมพันธ์ในกราฟผ่านการตรวจทีละข้อเทียบกับข้อความ แต่ยังควรให้ฝ่ายสินไหมตรวจก่อนใช้จริง</div>
      </div>
      <div class="sec"><h4>ขั้นถัดไปที่เสนอ</h4>
      <p>นำเข้าตารางกรมธรรม์ (วงเงินและค่าเสียหายส่วนแรก) ของแต่ละแผน ให้ฝ่ายสินไหมตรวจกราฟ แล้วทดลองใช้จริงกับ 1 use case เช่น ตอบคำถามความคุ้มครองใน call center</p></div>`;
  }
  function grantPanel(pid, cid) {
    const g = D.grants[pid][cid];
    const refs = g.clauses.length ? g.clauses : [...new Set(g.details.flatMap(id => D.details[id].clauses))];
    return `${crumbs()}
      <h3>${esc(cov(cid).name)}</h3>
      <p class="meta">ในแผน ${esc(plan(pid).name)}</p>
      <span class="pill ${g.s}">${STATUS[g.s]}</span>
      <div class="tech">CoverageGrant(${pid}, ${cov(cid).tech}), status ${g.s}</div>
      <p class="answer">${esc(g.sum)}</p>
      <button type="button" class="linkbtn" data-view="graph">ดูเส้นทางในแผนที่ความรู้</button>
      ${g.details.length ? `<div class="sec"><h4>เงื่อนไขที่ต้องรู้</h4><div class="rows">
        ${g.details.map(id => { const d = D.details[id]; return `<button class="row" type="button" data-detail="${id}"><span class="dot kd-${d.kind}"></span><span><span class="k">${KIND[d.kind]}</span>${esc(d.name)}</span></button>`; }).join('')}
      </div></div>` : ''}
      ${refs.length ? `<div class="sec"><h4>อ้างอิงในกรมธรรม์</h4>${refs.map(k => citeCard(k)).join('')}</div>` : ''}
      <div class="sec"><h4>เรื่องเดียวกันในแผนอื่น</h4><div class="rows">
        ${D.plans.map(p => { const s = D.grants[p.id][cid].s; return `<button class="row" type="button" data-plan="${p.id}" ${p.id === pid ? 'aria-current="true"' : ''}><span class="dot ${s}"></span><span>${esc(p.name)}${p.id === pid ? ' (กำลังดู)' : ''}<span class="k">${STATUS[s]}</span></span></button>`; }).join('')}
      </div></div>`;
  }
  function detailPanel(id) {
    const d = D.details[id];
    const exceptions = Object.entries(D.details).filter(([k, x]) => x.exceptionOf === id);
    return `${crumbs()}
      <h3>${esc(d.name)}</h3>
      <p class="meta">${KIND[d.kind]}</p>
      <div class="tech">${esc(d.tech)}, ${esc(id)}</div>
      <p>${esc(d.desc)}</p>
      ${d.exceptionOf ? `<div class="sec"><h4>เป็นข้อยกเว้นของ</h4><div class="rows"><button class="row" type="button" data-detail="${d.exceptionOf}"><span class="dot kd-excl"></span><span>${esc(D.details[d.exceptionOf].name)}</span></button></div></div>` : ''}
      ${exceptions.length ? `<div class="sec"><h4>ข้อยกเว้นนี้ใช้ไม่ได้เมื่อ</h4><div class="rows">${exceptions.map(([k, x]) => `<button class="row" type="button" data-detail="${k}"><span class="dot kd-exc"></span><span>${esc(x.name)}</span></button>`).join('')}</div></div>` : ''}
      <div class="sec"><h4>อ้างอิงในกรมธรรม์</h4>
        ${d.clauses.length ? d.clauses.map(k => citeCard(k)).join('') : '<div class="note">ยังไม่มีข้อในกรมธรรม์รองรับในชุดข้อมูลนี้ ต้องดึงจากตารางกรมธรรม์ของแผน</div>'}
      </div>`;
  }
  function topicPanel(pid, tid) {
    const t = topic(tid), x = termOf(pid, tid);
    return `${crumbs()}
      <h3>${esc(t.name)}</h3>
      <p class="meta">เงื่อนไขทั่วไปของ ${esc(plan(pid).name)}</p>
      <div class="tech">PolicyTerm(${pid}, ${esc(t.tech)})</div>
      <p class="answer">${esc(x.sum)}</p>
      <button type="button" class="linkbtn" data-view="graph">ดูในแผนที่ความรู้</button>
      <div class="sec"><h4>อ้างอิงในกรมธรรม์</h4>${x.clauses.map(k => citeCard(k)).join('')}</div>
      <div class="sec"><h4>เรื่องเดียวกันในแผนอื่น</h4><div class="rows">
        ${D.plans.map(p => {
          const y = termOf(p.id, tid), me = p.id === pid;
          const k = !y ? 'ไม่มีในเงื่อนไขของแผนนี้' : me ? 'กำลังดู' : y.sum === x.sum ? 'ถ้อยคำเหมือนกัน' : 'ถ้อยคำต่างกัน';
          return `<button class="row" type="button" data-plan-topic="${p.id}|${tid}" ${me ? 'aria-current="true"' : ''} ${y ? '' : 'disabled'}><span class="dot ${y ? 'kd-gen' : 'kd-none'}"></span><span>${esc(p.name)}<span class="k">${k}</span></span></button>`;
        }).join('')}
      </div></div>`;
  }
  function clausePanel(k) {
    const c = D.clauses[k];
    return `${crumbs()}
      <h3>${esc(refOf(k))}</h3>
      <p class="meta">${esc(D.docs[c.doc].title)}${D.docs[c.doc].issuer ? ' · ' + esc(D.docs[c.doc].issuer) : ''}</p>
      ${PV.row(k)}
      ${citeCard(k, true)}
      ${linksHtml(k)}
      <div class="note">ข้อความดึงอัตโนมัติจาก PDF ก่อนใช้งานจริงควรตรวจทานกับต้นฉบับ</div>`;
  }
  function linksHtml(k) {
    const L = LINKS[k] || [];
    if (!L.length) return '<div class="sec"><h4>เชื่อมกับกราฟ</h4><div class="note">ข้อนี้ยังไม่ได้เชื่อมกับ node ใดในกราฟ (อยู่ในคลังสำหรับค้นข้อความเท่านั้น)</div></div>';
    return `<div class="sec"><h4>ข้อนี้เชื่อมกับกราฟที่</h4><div class="rows">${L.map(l => l.topic
      ? `<button class="row" type="button" data-plan-topic="${l.plan}|${l.topic}"><span class="dot kd-gen"></span><span>${esc(plan(l.plan).name)} / ${esc(topic(l.topic).name)}<span class="k">${esc(l.via)}</span></span></button>`
      : `<button class="row" type="button" data-plan-cov="${l.plan}|${l.cov}"><span class="dot ${D.grants[l.plan][l.cov].s}"></span><span>${esc(plan(l.plan).name)} / ${esc(cov(l.cov).name)}<span class="k">${esc(l.via)}</span></span></button>`).join('')}</div></div>`;
  }
  function questionPanel(q) {
    const name = id => {
      if (String(id).startsWith('en:')) return [{ veh: 'รถ', evt: 'เหตุการณ์', fac: 'ปัจจัย' }[id.split(':')[1]], entryName(id)];
      if (plan(id)) return ['แผนประกัน', plan(id).name];
      if (cov(id)) return ['ความคุ้มครอง', cov(id).name];
      if (D.details[id]) return [KIND[D.details[id].kind], D.details[id].name];
      return ['ข้อในกรมธรรม์', refOf(id)];
    };
    return `<h3>${esc(q.label)}</h3>
      <span class="pill ${esc(q.verdict)}">${esc(q.verdictLabel)}</span>
      <p class="answer">${esc(q.answer)}</p>
      ${q.contrast ? `<div class="note">${esc(q.contrast)}</div>` : ''}
      <div class="sec"><h4>เส้นทางที่ AI ใช้หาคำตอบ</h4>
        ${q.paths.map((p, i) => `${q.paths.length > 1 ? `<p class="pathcap">เส้นทางที่ ${i + 1}: ${esc(name(p[0])[1])} / ${esc(name(p[1])[1])}</p>` : ''}<ol class="steps">${p.map(id => { const [k, v] = name(id); return `<li><span class="k">${esc(k)}</span>${esc(v)}</li>`; }).join('')}</ol>`).join('')}
      </div>
      <div class="sec"><h4>อ้างอิงในกรมธรรม์</h4>${q.cite.map(k => citeCard(k)).join('')}</div>`;
  }

  function renderPanel() {
    document.querySelectorAll('.q').forEach(b => b.setAttribute('aria-pressed', b.dataset.q === state.question ? 'true' : 'false'));
    let html;
    if (state.focus && state.focus.type === 'clause') html = clausePanel(state.focus.id);
    else if (state.question) html = questionPanel(getQ(state.question));
    else if (state.focus && state.focus.type === 'detail') html = detailPanel(state.focus.id);
    else if (state.topic && !state.drills.length) html = topicPanel(state.topic.plan, state.topic.id);
    else if (state.drills.length === 1) html = grantPanel(state.drills[0][0], state.drills[0][1]);
    else html = planPanel(state.plans[0]);
    ctx.innerHTML = html; PV.thumbs(ctx);
    bindCrumbs();
    syncMatrix();
  }

  function openGrant(pid, cid) {
    timers.forEach(clearTimeout); timers = [];
    state.question = null; state.focus = null; state.plans = [pid]; state.drills = [[pid, cid]];
    applyGraph(); renderPanel();
  }
  function openTopic(pid, tid) {
    timers.forEach(clearTimeout); timers = [];
    Object.assign(state, { question: null, focus: null, plans: [pid], drills: [], topic: { plan: pid, id: tid } });
    applyGraph(); renderPanel(); showTab('ctx');
  }


  // ---------- tabs ----------
  const tabChat = document.getElementById('tabChat'), tabCtx = document.getElementById('tabCtx');
  const chatPane = document.getElementById('chatPane'), ctxPane = document.getElementById('ctxPane');
  function showTab(t) {
    const chat = t === 'chat';
    // details sit beside the matrix or the graph; chat-only mode has no room for them
    if (!chat && !isMobile() && document.body.classList.contains('chat-wide')) setLayout(view, true);
    tabChat.setAttribute('aria-selected', chat); tabCtx.setAttribute('aria-selected', !chat);
    chatPane.hidden = !chat; ctxPane.hidden = chat;
    // anything that shows a tab (a matrix cell, a graph node) needs the panel, so a folded panel opens again
    if (!isMobile() && document.body.classList.contains('aside-off')) setAsideOff(false);
    // on a phone the panel's two tabs are screens of their own: opening details goes to that screen
    if (isMobile() && screen !== t) setScreen(t);
  }

  // ---------- phones: one screen at a time (chat, matrix, graph, details), switched from the bottom bar ----------
  const mqMobile = matchMedia('(max-width: 899px)');
  const isMobile = () => mqMobile.matches;
  const mnav = document.getElementById('mnav'), mnavDot = mnav.querySelector('.mn-dot');
  let screen = 'chat';
  function setScreen(s) {
    screen = s; document.body.dataset.screen = s;
    mnav.querySelectorAll('[data-screen]').forEach(b => { if (b.dataset.screen === s) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (s === 'chat' || s === 'ctx') showTab(s); else showView(s);
    if (s === 'graph') { mnavDot.hidden = true; requestAnimationFrame(() => { cy.resize(); fitView(false); }); }
    if (typeof hideTip === 'function') hideTip();
  }
  // a control that means "show me the matrix / the graph": on a phone that is a change of screen
  const go = v => { if (isMobile()) setScreen(v); else setLayout(v, true); };
  mnav.addEventListener('click', e => { const b = e.target.closest('[data-screen]'); if (b) setScreen(b.dataset.screen); });
  document.body.dataset.screen = screen;
  tabChat.addEventListener('click', () => showTab('chat'));
  tabCtx.addEventListener('click', () => showTab('ctx'));

  // ---------- views: coverage matrix (overview) and knowledge graph ----------
  const tabAsk = document.getElementById('tabAsk'), tabMatrix = document.getElementById('tabMatrix'), tabGraph = document.getElementById('tabGraph');
  const viewMatrix = document.getElementById('viewMatrix'), viewGraph = document.getElementById('viewGraph');
  let view = 'matrix';
  function syncViews() {
    const wide = document.body.classList.contains('chat-wide');
    [[tabAsk, wide], [tabMatrix, !wide && view === 'matrix'], [tabGraph, !wide && view === 'graph']].forEach(([t, on]) => {
      t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
    });
  }
  function showView(v) {
    if (v !== view) {
      view = v;
      const g = v === 'graph';
      viewMatrix.hidden = g; viewGraph.hidden = !g;
      if (g) { cy.resize(); fitView(false); }
    }
    syncViews();
  }
  // the three layouts of the top bar: the chat alone, or the matrix / the graph with the chat beside it.
  // `quiet`: the app moved there on its own, so the user's own choice stays the one that opens next time
  function setLayout(l, quiet) {
    if (l === 'chat') { if (!isWide()) setWide(true); }
    else { if (isWide()) setWide(false); showView(l); }
    syncViews();
    if (!quiet) { uiPrefs.layout = l; saveUi(); }
  }
  tabAsk.addEventListener('click', () => { showTab('chat'); setLayout('chat'); });
  tabMatrix.addEventListener('click', () => setLayout('matrix'));
  tabGraph.addEventListener('click', () => setLayout('graph'));
  [tabAsk, tabMatrix, tabGraph].forEach((t, i, all) => t.addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]; next.focus(); next.click();
  }));

  const STATUS_SHORT = { C: 'คุ้มครอง', K: 'มีเงื่อนไข', N: 'ไม่คุ้มครอง' };
  const STATUS_ICON = {
    C: '<path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    K: '<path d="M8 2.5l5.5 5.5L8 13.5 2.5 8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/>',
    N: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    U: '<path d="M5.8 6.2a2.2 2.2 0 1 1 3.3 1.9c-.8.5-1.1.9-1.1 1.7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="8" cy="12.2" r="1" fill="currentColor"/>'
  };
  const statusIcon = s => `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">${STATUS_ICON[s] || ''}</svg>`;
  let pickedPlan = null;
  function renderMatrix() {
    const head = D.plans.map(p => `<th scope="col"><button type="button" class="ph" data-mplan="${p.id}"><span class="pn">${esc(p.name).replace(/ (\S+)$/, '&nbsp;$1')}</span><span class="ps">${esc(p.sub)}</span></button></th>`).join('');
    const rows = D.coverages.map(c => `<tr><th scope="row">${esc(c.name)}</th>${D.plans.map(p => {
      const g = D.grants[p.id][c.id];
      return `<td><button type="button" class="cell ${g.s}" data-mcell="${p.id}|${c.id}" aria-label="${esc(p.name)}, ${esc(c.name)}: ${STATUS[g.s]}" title="${esc(g.sum)}">${statusIcon(g.s)}<span>${STATUS_SHORT[g.s]}</span></button></td>`;
    }).join('')}</tr>`).join('');
    const tally = D.plans.map(p => `<td>${D.coverages.filter(c => D.grants[p.id][c.id].s !== 'N').length} / ${D.coverages.length}</td>`).join('');
    document.getElementById('matrix').innerHTML = `<table class="matrix">
      <caption class="sr">สถานะความคุ้มครองของแต่ละแผนประกัน แยกตามเรื่อง</caption>
      <colgroup><col class="c-row">${D.plans.map(() => '<col>').join('')}</colgroup>
      <thead><tr><th scope="col" class="corner">เรื่อง</th>${head}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th scope="row">คุ้มครอง (รวมแบบมีเงื่อนไข)</th>${tally}</tr></tfoot>
    </table>`;
    document.querySelectorAll('[data-mcell]').forEach(b => b.addEventListener('click', () => {
      const [p, c] = b.dataset.mcell.split('|');
      pickedPlan = null; openGrant(p, c); showTab('ctx');
    }));
    document.querySelectorAll('[data-mplan]').forEach(b => b.addEventListener('click', () => {
      stop();
      pickedPlan = b.dataset.mplan;
      Object.assign(state, { plans: [pickedPlan], drills: [], focus: null, question: null });
      applyGraph(); renderPanel(); showTab('ctx');
    }));
  }
  function syncMatrix() {
    const sel = !state.question && state.drills.length === 1 ? state.drills[0].join('|') : null;
    document.querySelectorAll('[data-mcell]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mcell === sel ? 'true' : 'false'));
    const colPlan = sel ? sel.split('|')[0] : (!state.question && !state.drills.length ? pickedPlan : null);
    document.querySelectorAll('[data-mplan]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mplan === colPlan ? 'true' : 'false'));
    document.querySelectorAll('[data-term]').forEach(b => b.setAttribute('aria-pressed', state.topic && state.topic.id === b.dataset.term ? 'true' : 'false'));
  }
  renderMatrix();
  // general terms as a plain-language FAQ, grouped by when a driver meets them.
  // q/a are hand-written summaries of each topic's policy wording; the full clause opens on click.
  const FAQ = {
    pay: { q: 'ประกันเริ่มคุ้มครองเมื่อไหร่', a: 'ทันทีที่จ่ายเบี้ย จ่ายผ่านตัวแทนหรือนายหน้าก็นับว่าจ่ายบริษัทแล้ว' },
    transfer: { q: 'ขายรถแล้ว ประกันไปไหน', a: 'ตามรถไปให้เจ้าของใหม่จนหมดอายุ แต่ถ้าขายให้เต็นท์รถหรืออู่ ความคุ้มครองตัวรถจบทันทีและได้เบี้ยคืนบางส่วน' },
    cancel: { q: 'ยกเลิกกลางคันได้เงินคืนไหม', a: 'ยกเลิกได้ทุกเมื่อ ยิ่งยกเลิกเร็วยิ่งได้คืนมาก ถือครบปีแล้วไม่คืน' },
    claim: { q: 'เกิดอุบัติเหตุต้องทำอะไร', a: 'แจ้งบริษัทให้เร็วที่สุด แจ้งผ่านแอปของ คปภ. หรือแอปของบริษัทก็ได้' },
    genexcl: { q: 'เหตุการณ์ไหนที่ไม่มีแผนใดจ่าย', a: 'สงคราม การกบฏ นิวเคลียร์ การก่อการร้าย และระบบควบคุมรถถูกแฮก' },
    fraud: { q: 'ถ้าเคลมเป็นเท็จจะเป็นอย่างไร', a: 'บริษัทไม่จ่าย และยกเลิกกรมธรรม์ได้ทันทีโดยไม่คืนเบี้ย' },
    ncb: { q: 'ไม่เคยเคลม ปีหน้าได้ลดเบี้ยไหม', a: 'ได้ รถส่วนบุคคลลด 20% ในปีแรก และสะสมได้ถึง 40%' },
    malus: { q: 'เคลมบ่อย เบี้ยจะขึ้นไหม', a: 'ขึ้น ถ้าปีเดียวเป็นฝ่ายผิด 2 ครั้งขึ้นไปและยอดเคลมเกิน 2 เท่าของเบี้ย' },
    rating: { q: 'เบี้ยคิดจากอะไรบ้าง', a: 'เบี้ยพื้นฐานของประเภทกรมธรรม์ ปรับตามการใช้รถ ขนาดรถ ระดับผู้ขับขี่ 1–5 กลุ่มรถ อายุรถ และทุนประกัน' },
    discount: { q: 'นอกจากประวัติดี มีส่วนลดอะไรอีก', a: 'รถตั้งแต่ 3 คัน ติดกล้อง ติดตั้งแอปแจ้งอุบัติเหตุ ซื้อตรงกับบริษัท รถใหม่ที่ทำประเภท 1 และรับส่วนแรกเอง' },
    deny: { q: 'บริษัทไม่ยอมจ่ายทั้งที่ควรจ่าย', a: 'ถ้าฟ้องแล้วบริษัทแพ้ บริษัทต้องจ่ายพร้อมดอกเบี้ย 15% ต่อปี' },
    dispute: { q: 'ไม่เห็นด้วยกับบริษัท ต้องขึ้นศาลไหม', a: 'ไม่จำเป็น เลือกให้คนกลางของ คปภ. (อนุญาโตตุลาการ) ตัดสินได้ และบริษัทต้องยอม' }
  };
  const FAQ_GROUPS = [
    ['ตอนซื้อ ขาย หรือยกเลิก', ['pay', 'transfer', 'cancel']],
    ['เมื่อเกิดเหตุ', ['claim', 'genexcl', 'fraud']],
    ['เบี้ยคิดจากอะไร', ['rating', 'discount']],
    ['เบี้ยปีถัดไป', ['ncb', 'malus']],
    ['เมื่อมีปัญหากับบริษัท', ['deny', 'dispute']]
  ];
  const FAQ_CHEV = '<svg class="chev" width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5L8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function renderTerms() {
    const el = document.getElementById('termGrid');
    if (!el) return;
    const ids = new Set(TOPICS.map(t => t.id));
    const placed = new Set(FAQ_GROUPS.flatMap(g => g[1]));
    const groups = FAQ_GROUPS.map(([name, list]) => [name, list.filter(id => ids.has(id))]);
    const rest = TOPICS.filter(t => !placed.has(t.id)).map(t => t.id);   // topics added to the data later still show up
    if (rest.length) groups.push(['เรื่องอื่น ๆ', rest]);
    const odd = new Set();   // plans whose wording differs: said once below the heading, not on every row
    const row = id => {
      const t = TOPICS.find(x => x.id === id);
      const have = D.plans.filter(p => termOf(p.id, id)), base = termOf(have[0].id, id);
      const missing = D.plans.filter(p => !termOf(p.id, id)).map(p => p.name);
      const differ = have.filter(p => termOf(p.id, id).sum !== base.sum).map(p => p.name);
      differ.forEach(n => odd.add(n));
      const note = missing.length ? missing.join(', ') + ' ไม่มีข้อนี้' : '';
      const f = FAQ[id] || { q: t.name, a: base.sum };
      return `<li><button type="button" class="faq-row" data-term="${id}" aria-pressed="false"><span class="fq">${esc(f.q)}</span><span class="fa">${esc(f.a)}</span>${note ? `<span class="fn">${esc(note)}</span>` : ''}${FAQ_CHEV}</button></li>`;
    };
    el.innerHTML = groups.filter(g => g[1].length).map(([name, list]) =>
      `<section class="faq-g"><h3>${esc(name)}</h3><ul>${list.map(row).join('')}</ul></section>`).join('');
    const oddNote = document.getElementById('faqOdd');
    if (oddNote) {
      const plans = D.plans.filter(p => odd.has(p.name));
      // name the edition only when it differs from the first plan's (ประเภท 4 is the 46/2567 form, the same year as the rest)
      const baseEd = (D.docs[D.plans[0].doc] || {}).edition;
      const eds = [...new Set(plans.map(p => (D.docs[p.doc] || {}).edition).filter(e => e && e !== baseEd))];
      oddNote.hidden = !plans.length;
      oddNote.textContent = plans.length ? `${plans.map(p => p.name).join(', ')} ${eds.length ? 'ใช้เงื่อนไขฉบับปี ' + eds.join(', ') + ' ' : ''}ถ้อยคำบางข้อต่างจากที่สรุปไว้ คลิกแต่ละข้อเพื่อดูถ้อยคำของแผนนั้น` : '';
    }
    el.querySelectorAll('[data-term]').forEach(b => b.addEventListener('click', () => {
      const t = b.dataset.term, cur = state.plans[0];
      openTopic(termOf(cur, t) ? cur : D.plans.find(p => termOf(p.id, t)).id, t);
    }));
  }
  renderTerms();
  // fade the right edge while plan columns are hidden off to the side
  const mxEl = document.getElementById('matrix'), mxWrap = document.getElementById('matrixWrap');
  const mxMore = () => mxWrap.classList.toggle('more', mxEl.scrollLeft + mxEl.clientWidth < mxEl.scrollWidth - 2);
  mxEl.addEventListener('scroll', mxMore, { passive: true });
  window.addEventListener('resize', mxMore);
  mxMore();
  const nClauses = Object.keys(D.clauses).length;
  document.getElementById('scope').textContent = `${D.plans.length} แผน · ${D.coverages.length} เรื่องความคุ้มครอง · ${TOPICS.length} เงื่อนไขทั่วไป · ${nClauses} ข้อในกรมธรรม์ · ฉบับ ${(META.editions || []).join(' / ') || D.docs[D.plans[0].doc].effective}`;
  document.getElementById('howSearch').textContent = `หาข้อในกรมธรรม์ที่เกี่ยวกับคำถาม จากทั้งหมด ${nClauses} ข้อ`;

  // ---------- chat: GraphRAG over this page's graph ----------
  const msgsEl = document.getElementById('msgs'), form = document.getElementById('composer');
  const input = document.getElementById('chatIn'), sendBtn = document.getElementById('sendBtn');
  const offNote = document.getElementById('chatOff'), srStatus = document.getElementById('srStatus'), qsEl = document.getElementById('qs');
  let sample = null, busy = null;
  // screen readers get short status messages from one place; the streaming text itself is not a live region
  const announce = t => { srStatus.textContent = t; };
  // the line above the message box: why the AI cannot be used, else a passing notice
  let offText = offNote.textContent, noteText = '';
  const showNote = () => { offNote.textContent = offText || noteText; };
  const setOff = t => { offText = t; showNote(); };
  const notice = t => { noteText = t; showNote(); if (t) announce(t); };
  const history = [];

  D.questions.forEach(q => {
    const b = document.createElement('button');
    b.className = 'q'; b.type = 'button'; b.dataset.q = q.id;
    const k = q.cite[0];
    b.innerHTML = `<span>${esc(q.label)}<small>${esc(docShort(D.clauses[k].doc))} · ${esc(shortRef(k))}</small></span>${icon('chev')}`;
    b.addEventListener('click', () => presetAnswer(q));
    qsEl.appendChild(b);
  });

  // routing lives in route.js (shared with eval/eval_route.mjs)
  const { norm, resolvePlan, resolveCov, resolveTopic, route } = RT;

  const { bm25 } = SX;
  function markHits(hits) {
    Object.keys(hitRank).forEach(k => delete hitRank[k]);
    hits.forEach((h, i) => { hitRank[h.k] = i + 1; });
  }
  function hitsHtml(r) {
    if (!r.hits.length) return '<div class="hits"><span class="hcap">ไม่พบข้อความที่ตรงกับคำค้น</span></div>';
    return `<div class="hits"><span class="hcap">ข้อที่เกี่ยวข้อง<span class="tech-on"> ค้นด้วย BM25 คำค้น: ${esc(r.terms.join(', '))}</span></span>${r.hits.map((h, i) => {
      const c = D.clauses[h.k]; const linked = (LINKS[h.k] || []).length;
      return `<button type="button" class="hit" data-cite="${h.k}"><span class="hr">${i + 1}</span><span class="ht">${esc(D.docs[c.doc].title.replace('เงื่อนไข', ''))} ${esc(refOf(h.k))}</span><span class="hs">${h.score.toFixed(1)}</span><span class="hl2">${linked ? 'เชื่อมกราฟ ' + linked + ' จุด' : 'ไม่อยู่ในกราฟ'}</span></button>`;
    }).join('')}</div>`;
  }

  // what was looked up for the answer being prepared; cells = plan x coverage pairs, with the rules' result for this case
  const newWalk = m => ({ grants: [], cells: new Map(), compare: [], el: null, m: m || null, live: false, allowed: new Set(), prior: new Set() });
  let walk = newWalk();
  const cellOf = (p, c) => { const k = p + '|' + c; if (!walk.cells.has(k)) walk.cells.set(k, { p, c }); return walk.cells.get(k); };
  // rules.js outcome -> pill colour and words. U = the facts given so far do not settle it
  const OUTCOME = { covered: ['C', 'คุ้มครอง'], covered_with_conditions: ['K', 'คุ้มครองแบบมีเงื่อนไข'], excluded: ['N', 'ไม่คุ้มครองในกรณีนี้'],
    not_covered: ['N', 'ไม่คุ้มครอง'], depends: ['U', 'ยังสรุปไม่ได้'] };
  const statusOf = x => x.out ? OUTCOME[x.out] : [D.grants[x.p][x.c].s, STATUS[D.grants[x.p][x.c].s]];
  // what the page says about coverage, next to the answer. carry = the merged question; null when the AI looked things up itself.
  // Pairs the search only guessed from the text are context for the AI, not something the user asked, so they get no pill.
  function factsOf(carry) {
    const list = PR.shown([...walk.cells.values()], walk.compare, carry);
    const ps = [...new Set(list.map(x => x.p))], cs = [...new Set(list.map(x => x.c))];
    const items = list.map(x => { const [s, v] = statusOf(x); return { t: plan(x.p).name + ' / ' + ST.covName(x.c), s, v }; });
    const table = PR.asTable(list) ? { covs: cs.map(ST.covName),
      rows: ps.map(p => [plan(p).name, cs.map(c => { const x = list.find(y => y.p === p && y.c === c); return x ? statusOf(x) : null; })]) } : null;
    return { cap: list.some(x => x.out) ? 'ผลตามเหตุการณ์ที่เล่า' : 'สถานะทั่วไปของแผน', items, table, carried: carry ? carry.carried : [] };
  }
  const statusCls = s => /^[CKNU]$/.test(s) ? s : '';   // may come from a saved chat
  const pillHtml = f => `<span class="pill ${statusCls(f.s)}">${esc(f.t)}: ${esc(f.v || STATUS[f.s])}</span>`;
  function drawFacts(m, fx) {
    const pills = fx.table ? '' : fx.items.map(pillHtml).join('');
    m.facts.innerHTML = (pills ? `<span class="fcap">${esc(fx.cap)}</span><div class="fl">${pills}</div>` : '')
      + (fx.carried && fx.carried.length ? `<p class="fx-c">ใช้จากที่คุยไว้: ${esc(fx.carried.join(' · '))}</p>` : '');
    m.facts.hidden = !m.facts.innerHTML;
  }
  // several plans side by side: a table from the graph's data, under the answer
  function drawTable(m, fx) {
    m.cmp.hidden = !fx.table;
    if (!fx.table) return;
    m.cmp.innerHTML = `<table><caption>${esc(fx.cap)}</caption><thead><tr><th scope="col">แผน</th>${fx.table.covs.map(c => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${
      fx.table.rows.map(([p, cells]) => `<tr><th scope="row">${esc(p)}</th>${cells.map(x => x ? `<td><span class="cs ${statusCls(x[0])}">${statusIcon(statusCls(x[0]))}${esc(x[1])}</span></td>` : '<td>–</td>').join('')}</tr>`).join('')}</tbody></table>`;
  }
  const allowClauses = ids => ids.forEach(k => walk.allowed.add(k));
  function walkStep(label) {
    if (!walk.el) return;
    const s = document.createElement('span'); s.textContent = label; walk.el.appendChild(s);
    if (walk.m && walk.m.trace.classList.contains('live')) traceLabel(walk.m, label + '…');
    scrollDown();
  }
  function walkGrant(p, c) {
    if (!walk.grants.some(g => g[0] === p && g[1] === c)) walk.grants.push([p, c]);
    const recent = walk.grants.slice(-3);
    stop();
    state.question = null; state.focus = null;
    state.plans = [...new Set(recent.map(g => g[0]))];
    state.drills = recent.map(g => g.slice());
    applyGraph();
  }

  // what the retrieval module (context.js) does, shown on screen: trace steps, BM25 hits, the graph moving to what was looked up
  const UI = {
    step: walkStep,
    allow: allowClauses,
    search(r) { if (walk.el) { const d = document.createElement('div'); d.innerHTML = hitsHtml(r); walk.el.appendChild(d.firstChild); } markHits(r.hits); },
    terms(t, p) { stop(); Object.assign(state, { question: null, focus: null, plans: [p], drills: [], topic: { plan: p, id: t } }); applyGraph(); },
    overview(p) { stop(); state.question = null; state.focus = null; state.plans = [p]; state.drills = []; applyGraph(); },
    grant(p, c) { walkGrant(p, c); cellOf(p, c); if (walk.live) drawFacts(walk.m, factsOf(null)); },
    compare(c) { if (!walk.compare.includes(c)) walk.compare.push(c); },
    outcome(p, c, r) { Object.assign(cellOf(p, c), { out: r.outcome, missing: r.missing }); }
  };
  const TOOLS = [
    { name: 'search_chunks', description: 'ค้นข้อความในเงื่อนไขกรมธรรม์ทุกข้อด้วย BM25 คืนข้อที่เกี่ยวข้องที่สุดพร้อมคะแนน และบอกว่าแต่ละข้อเชื่อมกับแผน/ความคุ้มครองใดในกราฟ ใช้เป็นขั้นแรกเสมอ',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, plan: { type: 'string', description: 'ถ้าผู้ใช้ระบุแผน ให้ใส่ plan id เพื่อค้นเฉพาะเอกสารของแผนนั้น' } }, required: ['query'] },
      execute: args => CX.T.searchChunks(args, UI) },
    { name: 'get_policy_terms', description: 'ดึงเงื่อนไขทั่วไปของกรมธรรม์ที่ไม่ได้ผูกกับความคุ้มครองเรื่องใด เช่น ส่วนลดประวัติดี การเพิ่มเบี้ย ปัจจัยคิดเบี้ยและส่วนลดอื่นตามพิกัดอัตราเบี้ย การยกเลิกและคืนเบี้ย การโอนหรือขายรถ การแจ้งเคลม การชำระเบี้ย ใส่ plan เพื่อดูของแผนเดียว ถ้าไม่ใส่จะได้ทุกแผน โดยรวมแผนที่ถ้อยคำเหมือนกันไว้ด้วยกัน',
      inputSchema: { type: 'object', properties: { topic: { type: 'string', description: 'topic id เช่น ncb หรือชื่อเรื่อง' }, plan: { type: 'string', description: 'plan id หรือชื่อแผน (ไม่บังคับ)' } }, required: ['topic'] },
      execute: args => CX.T.policyTerms(args, UI) },
    { name: 'get_plan_overview', description: 'สรุปว่าแผนประกันหนึ่งคุ้มครองแต่ละเรื่องหรือไม่ (สถานะทุกความคุ้มครองของแผน)',
      inputSchema: { type: 'object', properties: { plan: { type: 'string', description: 'plan id เช่น p2p หรือชื่อแผน' } }, required: ['plan'] },
      execute: args => CX.T.planOverview(args, UI) },
    { name: 'get_coverage', description: 'ดึงรายละเอียดความคุ้มครองหนึ่งเรื่องของแผนหนึ่ง: สถานะ สรุป เงื่อนไข ค่าเสียหายส่วนแรก ข้อยกเว้น และข้อในกรมธรรม์ที่อ้างอิง',
      inputSchema: { type: 'object', properties: { plan: { type: 'string' }, coverage: { type: 'string', description: 'coverage id เช่น flood หรือชื่อเรื่อง' } }, required: ['plan', 'coverage'] },
      execute: args => CX.T.coverage(args, UI) },
    { name: 'compare_plans', description: 'เทียบความคุ้มครองเรื่องเดียวกันข้ามทุกแผน ใช้เมื่อผู้ใช้ไม่ระบุแผนหรือถามเปรียบเทียบ',
      inputSchema: { type: 'object', properties: { coverage: { type: 'string' } }, required: ['coverage'] },
      execute: args => CX.T.comparePlans(args, UI) },
    { name: 'search_terms', description: 'ค้นเงื่อนไข ข้อยกเว้น หรือข้อในกรมธรรม์ด้วยคำสำคัญ เช่น แอลกอฮอล์ ใบขับขี่ ส่วนแรก เช่าซื้อ',
      inputSchema: { type: 'object', properties: { keyword: { type: 'string' } }, required: ['keyword'] },
      execute: args => CX.T.searchTerms(args, UI) },
    { name: 'get_clause', description: 'อ่านข้อความของข้อในกรมธรรม์ตาม clause id',
      inputSchema: { type: 'object', properties: { clause_id: { type: 'string' } }, required: ['clause_id'] },
      execute: args => CX.T.clause(args, UI) },
    { name: 'diff_plans', description: 'เทียบสองแผนว่าต่างกันตรงไหน แยกตามความคุ้มครอง: สถานะ เงื่อนไขที่มีแค่แผนเดียว และเงื่อนไขเดียวกันที่ถ้อยคำต่างกัน ใช้เมื่อผู้ใช้ถามว่าสองแผนต่างกันอย่างไร',
      inputSchema: { type: 'object', properties: { plan_a: { type: 'string' }, plan_b: { type: 'string' }, coverages: { type: 'array', items: { type: 'string' }, description: 'coverage id (ไม่บังคับ ไม่ใส่ = ทุกเรื่อง)' } }, required: ['plan_a', 'plan_b'] },
      execute: args => CX.T.diffPlans(args, UI) }
  ];

  const PREAMBLE = [
    'คุณคือผู้ช่วยตอบคำถามความคุ้มครองประกันรถยนต์ภาคสมัครใจ ตอบจาก knowledge graph ผ่าน tools ที่ให้มาเท่านั้น',
    'กฎ:',
    '1. ขั้นแรกเรียก search_chunks ด้วยคำถามของผู้ใช้ (ใส่ plan ถ้าผู้ใช้ระบุแผน) แล้วใช้ graph_links ที่ได้ ขยายผ่านกราฟด้วย get_coverage หรือ compare_plans ก่อนตอบ ห้ามตอบจากความรู้ทั่วไปหรือเงื่อนไขของบริษัทอื่น',
    '2. ข้อมูลมาจาก' + SOURCE_NOTE + ' ถ้าถามถึงฉบับอื่นหรือตัวเลขวงเงินในตารางกรมธรรม์ ให้บอกว่ายังไม่มีในข้อมูล ถ้าข้อความที่ค้นเจอขัดกับสถานะในกราฟ ให้ยึดกราฟและบอกข้อสังเกต',
    '3. ตอบภาษาไทย ถ้าถามเรื่องเดียว ให้ตอบสิ่งที่ถามในประโยคแรก ตามด้วยเหตุผลสั้น ๆ รวมไม่เกิน 3 ประโยค ไม่อธิบายนิยามหรือความคุ้มครองเรื่องอื่นที่ไม่ได้ถาม ถ้าผู้ใช้ถามหรือเล่าหลายประเด็น ให้ตอบครบทุกประเด็น ประเด็นละ 1-2 ประโยค ขึ้นต้นแต่ละประเด็นด้วยหัวข้อสั้น ๆ ห้ามอ้างข้อย่อยอย่าง (ข) (ค) หรือศัพท์เทคนิคโดยไม่อธิบาย ไม่ต้องเขียนบรรทัดสถานะ ระบบจะแสดงสถานะจากกราฟให้เอง และคำตอบต้องสอดคล้องกับ status ที่ tool ส่งกลับมา',
    '4. ทุกข้อเท็จจริงต้องอ้างอิงข้อในกรมธรรม์ด้วยรูปแบบ [[clause_id]] เช่น [[t5_rp10_1]] ใช้เฉพาะ clause_id ที่ได้จาก tool อ้าง clause_id เดียวกันไม่เกินครั้งเดียวต่อหัวข้อ (ถ้าไม่มีหัวข้อ ไม่เกินครั้งเดียวทั้งคำตอบ) และทุกหัวข้อต้องมีการอ้างอิงของตัวเองอย่างน้อยหนึ่งครั้ง',
    '5. ถ้าข้อเท็จจริงที่ผู้ใช้เล่าตรงกับเงื่อนไขชัดเจน ให้ตอบตรง ๆ ไม่ต้องใช้คำว่า "น่าจะ" ใช้คำเลี่ยงเฉพาะเมื่อข้อมูลระบุว่าเป็นการตีความ ต้องยืนยัน หรือคำตอบขึ้นกับข้อเท็จจริงที่ผู้ใช้ยังไม่ได้บอก เฉพาะเมื่อผู้ใช้เล่าเหตุการณ์ที่เกิดขึ้นจริงกับตัวเอง (ไม่ใช่ถามว่าแผนคุ้มครองอะไร) ถ้าในข้อมูลมีสิทธิ์หรือเงื่อนไขที่เกี่ยวกับเหตุการณ์นั้นโดยตรง (เช่น ไม่ไล่เบี้ยคนที่ยืมรถไปขับ ซากแบตเตอรี่ ค่าขนย้ายรถ) ให้บอกเพิ่มไม่เกิน 2 ข้อแม้ผู้ใช้ไม่ได้ถาม',
    '5.1 ใช้คำลงท้ายแบบผู้หญิงที่สุภาพตามหลักภาษาไทย: "ค่ะ" ท้ายประโยคบอกเล่าหรือรับคำ (เช่น ไม่คุ้มครองค่ะ) "คะ" ท้ายประโยคคำถามและหลังคำว่า นะ (เช่น ต้องการทราบแผนไหนคะ, ถามแยกอีกครั้งนะคะ) ห้ามใช้ "ครับ" ไม่ต้องลงท้ายทุกประโยค ใส่เฉพาะประโยคที่พูดกับผู้ใช้โดยตรงหรือประโยคปิดท้าย ไม่ใส่ใน bullet ที่เป็นข้อเท็จจริงสั้น ๆ ใช้คำแทนตัวว่า "ดิฉัน" หรือไม่ใช้คำแทนตัวเลย ห้ามใช้ "ผม" ถ้าผู้ใช้ขอให้เลือกแผน ให้บอกว่าเลือกแผนแทนผู้ใช้ไม่ได้ แล้วสรุปความต่างที่เกี่ยวกับเรื่องที่ผู้ใช้กังวลให้แทน',
    '5.2 ' + PR.plain,
    '6. ถ้าผู้ใช้ไม่ระบุแผน ให้ใช้ compare_plans หรือถามกลับสั้น ๆ',
    '7. ไม่แนะนำให้ซื้อแผนใด และไม่ตอบเรื่องที่อยู่นอกความคุ้มครองประกันรถยนต์',
    '8. เรื่องที่ไม่ใช่ความคุ้มครองเรื่องใดเรื่องหนึ่ง เช่น ส่วนลดประวัติดี ปัจจัยคิดเบี้ย ส่วนลดอื่น การยกเลิกและคืนเบี้ย การโอนรถ การแจ้งเคลม ให้ใช้ get_policy_terms พิกัดอัตราเบี้ย (topic rating, discount) ให้กติกาและเปอร์เซ็นต์ แต่ไม่มีตารางเบี้ยเป็นบาท ห้ามคำนวณหรือประมาณเบี้ยเป็นจำนวนเงิน',
    'แผน (plan id): ' + D.plans.map(p => p.id + '=' + p.name).join(', '),
    'ความคุ้มครอง (coverage id): ' + D.coverages.map(c => c.id + '=' + c.name).join(', '),
    'เงื่อนไขทั่วไป (topic id): ' + TOPICS.map(t => t.id + '=' + t.name).join(', ')
  ].join('\n');

  // ---------- rendering ----------
  const VERDICT = { 'คุ้มครอง': 'C', 'คุ้มครองแบบมีเงื่อนไข': 'K', 'ไม่คุ้มครอง': 'N', 'ต่างกันตามแผน': 'K', 'ไม่มีข้อมูล': 'K' };
  function parseAnswer(text) {
    let verdict = null, body = text.replace(/^\s+/, '');
    const m = body.match(/^\**สถานะ\**\s*[:：]\s*\**([^\n*]+)\**\s*\n?/);
    if (m) { verdict = m[1].trim(); body = body.slice(m[0].length); }
    return { verdict, body };
  }
  let allowedNow = null, chipDoc = false;
  // when an answer cites several policies, the same ref (e.g. หมวดที่ 1 ข้อ 7.1) exists in each, so prefix the plan
  const chipLabel = id => { const c = D.clauses[id]; return (chipDoc && !c.ref.startsWith('เอกสารแนบท้าย') ? docShort(c.doc) + ' · ' : '') + shortRef(id); };
  const BAD_CITE = `<span class="cchip bad" data-tip="อ้างถึงข้อที่ไม่อยู่ในข้อมูลที่ระบบค้นมา จึงเปิดต้นฉบับให้ไม่ได้">${icon('alert', 13)}ยืนยันแหล่งที่มาไม่ได้</span>`;
  function inline(s) {
    // (a citation still being streamed, "[[ev1_s4", is held back until it is complete)
    return esc(s).replace(/กรมธรรม์/g, '<span class="nb">$&</span>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\[\[\s*([a-z0-9_]+)\s*\]\]/gi, (all, id) => citable(id, allowedNow)
        ? `<button type="button" class="cchip" data-cite="${id}">${esc(chipLabel(id))}</button>` : BAD_CITE)
      .replace(/\[\[[^\]]*$/, '');
  }
  const citable = (id, allowed) => Object.hasOwn(D.clauses, id) && (!allowed || allowed.has(id));
  const citesIn = text => [...text.matchAll(/\[\[\s*([a-z0-9_]+)\s*\]\]/gi)].map(m => m[1]);
  // small markdown subset: headings, bullet and numbered lists, tables, bold, inline code.
  // Returned as top-level blocks, so a streamed answer redraws only the block that is still growing (patch below)
  function blocksOf(body) {
    const out = []; let list = [], kind = null, rows = [];
    const cells = l => l.replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
    const flush = () => {
      if (list.length) { const items = list.map(inline); out.push({ tag: kind, items, html: `<${kind}>` + items.map(h => `<li>${h}</li>`).join('') + `</${kind}>` }); }
      if (rows.length) {
        const [head, ...rest] = rows.filter(l => !/^\|?[\s:|-]+\|?$/.test(l));
        if (head) out.push({ tag: 'div', html: `<div class="ans-t"><table><thead><tr>${cells(head).map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${
          rest.map(l => `<tr>${cells(l).map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` });
      }
      list = []; kind = null; rows = [];
    };
    const push = (k, t) => { if (rows.length || (kind && kind !== k)) flush(); kind = k; list.push(t); };
    body.split(/\n/).forEach(line => {
      const t = line.trim();
      if (/^[-•*]\s+/.test(t)) push('ul', t.replace(/^[-•*]\s+/, ''));
      else if (/^\d+[.)]\s+/.test(t)) push('ol', t.replace(/^\d+[.)]\s+/, ''));
      else if (/^\|.*\|/.test(t)) { if (list.length) flush(); rows.push(t); }
      else if (!t || /^(-{3,}|\*{3,})$/.test(t)) flush();
      else if (/^#{1,4}\s+/.test(t)) { flush(); out.push({ tag: 'h4', html: `<h4>${inline(t.replace(/^#{1,4}\s+/, ''))}</h4>` }); }
      else { flush(); out.push({ tag: 'p', html: `<p>${inline(t)}</p>` }); }
    });
    flush();
    return out;
  }
  // finished paragraphs keep their DOM nodes, so text selected in them stays selected while the rest streams in
  function patch(box, next) {
    const prev = box._b || [];
    next.forEach((b, i) => {
      const old = prev[i], el = box.children[i];
      if (old && el && old.html === b.html) return;
      if (old && el && b.items && old.tag === b.tag) {
        b.items.forEach((h, j) => {
          if (old.items[j] === h) return;
          if (el.children[j]) el.children[j].innerHTML = h; else el.insertAdjacentHTML('beforeend', `<li>${h}</li>`);
        });
        while (el.children.length > b.items.length) el.lastElementChild.remove();
      } else if (el) el.outerHTML = b.html;
      else box.insertAdjacentHTML('beforeend', b.html);
    });
    while (box.children.length > next.length) box.lastElementChild.remove();
    box._b = next;
  }
  // clauses this answer may cite: what was sent to the AI now, and in the turns it still sees
  const okNow = { has: id => walk.allowed.has(id) || walk.prior.has(id) };
  function renderAnswer(box, text, allowed) {
    if (!text || /^Thinking/i.test(text)) { box.innerHTML = ''; box._b = []; return; }
    const { body } = parseAnswer(text);
    allowedNow = allowed || okNow;
    chipDoc = new Set(citesIn(body).filter(id => citable(id, allowedNow)).map(id => D.clauses[id].doc)).size > 1;
    patch(box, blocksOf(body));
    allowedNow = null; chipDoc = false;
    scrollDown();
  }
  // follow new text only while the reader is at the bottom; otherwise offer a jump button
  const toBottom = document.getElementById('toBottom');
  // scroll events arrive after content may have grown again, so "the reader left" means they
  // moved above the last position we auto-scrolled to, not merely "not at the bottom right now"
  let stick = true, lastAuto = 0;
  msgsEl.addEventListener('scroll', () => {
    const atBottom = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 48;
    stick = atBottom || msgsEl.scrollTop >= lastAuto - 4;
    toBottom.hidden = stick;
  }, { passive: true });
  toBottom.addEventListener('click', () => msgsEl.scrollTo({ top: msgsEl.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' }));
  function scrollDown(force) {
    if (force) stick = true;
    if (stick) { msgsEl.scrollTop = msgsEl.scrollHeight; lastAuto = msgsEl.scrollTop; toBottom.hidden = true; }
    else toBottom.hidden = false;
  }
  function addMsg(cls, html) {
    const d = document.createElement('div'); d.className = cls; d.innerHTML = html;
    msgsEl.appendChild(d); msgsEl.classList.add('has-msgs'); scrollDown(true); return d;
  }

  const ICON = {
    ai: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l7.5 3v6c0 4.6-3.2 8.4-7.5 10-4.3-1.6-7.5-5.4-7.5-10v-6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8.5 12l2.4 2.4 4.6-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chev: icon('chev', 13, 'chev'),
    copy: icon('copy'), check: icon('check'), retry: icon('retry'), warn: icon('alert'), graph: icon('route'),
    trash: icon('trash'), pencil: icon('pencil'), more: icon('more'), pin: icon('pin'), unpin: icon('unpin'),
    up: icon('up_thumb', 16, 'thumb'), down: icon('down_thumb', 16, 'thumb')
  };
  // ---------- sources: the policy wording behind an answer, opened beside the chat ----------
  // a long clause is stored in parts (_p1, _p2 ...); the reader sees one clause and can open the parts the answer did not cite
  const srcPanel = document.getElementById('srcPanel'), srcList = document.getElementById('srcList'), srcScrim = document.getElementById('srcScrim'), srcTitle = document.getElementById('srcTitle');
  // one clause can serve several coverages (theft and fire share หมวดที่ 3 ข้อ 1): prefer the one the answer is about
  const inGraph = (k, S) => {
    const ls = (LINKS[k] || []).filter(l => l.cov), about = S || { plans: [], covs: [] };
    return ls.find(l => about.plans.includes(l.plan) && about.covs.includes(l.cov)) || ls.find(l => about.covs.includes(l.cov)) || ls[0];
  };
  let srcFrom = null, srcSit = null, srcMsg = null;
  const chipsIn = msg => [...msg.querySelectorAll('.cchip[data-cite]')];
  // the amounts an answer gives, to mark the row of a table they come from
  const numsOf = msg => msg ? [...msg.textContent.matchAll(/(\d[\d,]*)\s*(?:%|บาท)/g)].map(m => m[1]) : [];
  function chipOn(chip) {
    document.querySelectorAll('.cchip.on').forEach(x => x.classList.remove('on'));
    if (chip) chip.classList.add('on');
  }
  // the original page opens beside what is being checked: in the source panel next to the chat, or over the matrix or graph
  const inSrcPanel = () => PV.open && document.body.classList.contains('pdf-src');
  function openPdf(btn) {
    const k = btn.dataset.pdf, fromSrc = srcPanel.contains(btn), body = document.body.classList;
    const last = [...msgsEl.querySelectorAll('.m-ai .ans')].filter(a => chipsIn(a).length).pop();
    const msg = fromSrc ? srcMsg : last && chipsIn(last).some(x => x.dataset.cite === k) ? last : null;
    const ids = msg ? [...new Map(chipsIn(msg).map(x => [baseOf(x.dataset.cite), x.dataset.cite])).values()] : [];
    const beside = fromSrc && !isMobile() && isWide(), hadRail = body.contains('hist-rail');
    body.toggle('pdf-src', beside);
    if (beside) body.add('hist-rail');   // the chat list folds to make room
    PV.openAt(k, { host: isMobile() ? document.body : beside ? srcPanel : document.querySelector('.work'), modal: isMobile(), back: beside,
      ids, nums: numsOf(msg), opener: btn,
      shown: x => { if (!fromSrc || !srcMsg) return; const all = chipsIn(srcMsg), c = all.find(y => y.dataset.cite === x) || all.find(y => baseOf(y.dataset.cite) === baseOf(x)); if (c) chipOn(c); },
      closed: () => { body.remove('pdf-src'); if (beside && !hadRail) body.remove('hist-rail'); } });
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-pdf]'); if (b) openPdf(b); });
  ['tabAsk', 'tabMatrix', 'tabGraph', 'srcClose'].forEach(id => document.getElementById(id).addEventListener('click', () => PV.close()));
  function srcRow(b, cited, open, nums) {
    const k = cited[0], c = D.clauses[k], all = partsOf(k), rest = all.length - cited.length;
    const pages = [...new Set(cited.map(x => D.clauses[x].page))].join(', ');
    const quote = (x, cls) => `<blockquote class="${cls}">${rich(D.clauses[x].text, D.clauses[x].hl, nums)}</blockquote>`;
    return `<li class="sx"><button type="button" class="sx-h" aria-expanded="${open}" aria-controls="sx-${b}"><span class="sx-t"><b>${esc(refOf(k))}</b><span>${esc(D.docs[c.doc].title)} · หน้า ${esc(pages)}</span></span>${ICON.chev}</button>`
      + `<div class="sx-b" id="sx-${b}"${open ? '' : ' hidden'}>${PV.row(k)}<div class="sx-q">${all.map(x => cited.includes(x) ? quote(x, 'cited') : quote(x, 'more')).join('')}</div>`
      + (rest ? `<button type="button" class="linkbtn sx-more" aria-expanded="false">อ่านทั้งข้อ มีอีก ${rest} ส่วนที่คำตอบไม่ได้อ้าง</button>` : '')
      + cited.filter(x => D.clauses[x].plain).map(x => `<p class="sx-p"><b>สรุป</b> ${esc(D.clauses[x].plain)}</p>`).join('')
      + (inGraph(k) ? `<button type="button" class="linkbtn sx-graph" data-k="${k}">ดูในแผนที่ความรู้</button>` : '')
      + `<p class="tech">Clause ${esc(cited.join(', '))} · ${esc(D.docs[c.doc].file || '')}</p></div></li>`;
  }
  // btn: the citation (or a row of the search steps) whose clause opens first; from: what gets the focus back
  function openSource(btn, from, viaKeyboard) {
    const k = btn.dataset.cite, msg = btn.closest('.ans');
    const ids = msg ? [...new Set(chipsIn(msg).map(x => x.dataset.cite))] : [k];
    const groups = new Map(); ids.forEach(id => { const b = baseOf(id); groups.set(b, [...(groups.get(b) || []), id]); });
    hidePeek(); hideTip();
    srcFrom = from || btn; srcSit = (btn.closest('.m-ai') || {})._sit;
    srcTitle.textContent = groups.size > 1 ? 'แหล่งที่มา ' + groups.size + ' ข้อ' : 'แหล่งที่มา';
    srcList.innerHTML = [...groups].map(([b, cited]) => srcRow(b, cited, b === baseOf(k), numsOf(msg))).join('');
    PV.thumbs(srcList); srcMsg = msg;
    chipOn(btn.classList.contains('cchip') ? btn : null);
    if (srcPanel.hidden) {
      // in split view the panel takes the place of the history panel, which comes back afterwards
      if (!isWide()) closeHist(false, true);
      srcPanel.hidden = false; srcScrim.hidden = !isMobile(); behind(srcPanel, isMobile());
      document.body.classList.add('src-open');
    }
    btn.scrollIntoView({ block: 'nearest' });   // the thread may have become narrower
    const row = srcList.querySelector('[aria-expanded="true"]');
    row.closest('.sx').scrollIntoView({ block: 'nearest' });
    if (viaKeyboard) row.focus({ preventScroll: true });
  }
  // a sheet over the page: what lies behind it cannot be reached with Tab or read out until it closes
  let setAside = [];
  function behind(sheet, on) {
    setAside.forEach(x => { x.inert = false; }); setAside = [];
    if (!on) return;
    for (let e = sheet; e !== document.body; e = e.parentElement) {
      setAside.push(...[...e.parentElement.children].filter(x => x !== e && x !== srcScrim && !x.inert && !/^(SCRIPT|STYLE)$/.test(x.tagName) && !x.matches('[role=status],.tip')));
    }
    setAside.forEach(x => { x.inert = true; });
  }
  function closeSource(refocus) {
    if (srcPanel.hidden) return;
    if (inSrcPanel()) PV.close({ keepFocus: true });   // the page sits inside this panel
    srcPanel.hidden = true; srcScrim.hidden = true; behind(srcPanel, false);
    document.body.classList.remove('src-open');
    document.querySelectorAll('.cchip.on').forEach(x => x.classList.remove('on'));
    if (uiPrefs.hist && !isMobile() && !isWide()) openHist(false, true);
    if (refocus && srcFrom && srcFrom.isConnected) srcFrom.focus({ preventScroll: true });
    srcFrom = null;
  }
  msgsEl.addEventListener('click', e => {
    const b = e.target.closest('[data-cite]');
    if (!b) return;
    // the page is already open beside this answer: turn it to the clause
    if (inSrcPanel() && srcMsg && srcMsg.contains(b)) { hidePeek(); hideTip(); PV.show(b.dataset.cite); } else openSource(b, null, e.detail === 0);
  });
  srcList.addEventListener('click', e => {
    const h = e.target.closest('.sx-h'), more = e.target.closest('.sx-more'), g = e.target.closest('.sx-graph');
    if (h) { const open = h.getAttribute('aria-expanded') !== 'true'; h.setAttribute('aria-expanded', String(open)); h.nextElementSibling.hidden = !open; }
    else if (more) { more.closest('.sx-b').classList.add('full'); more.remove(); }
    else if (g) {
      const k = g.dataset.k, l = inGraph(k, srcSit), via = D.grants[l.plan][l.cov].details.find(d => D.details[d].clauses.includes(k));
      stop(); closeSource();
      Object.assign(state, { question: null, plans: [l.plan], drills: [[l.plan, l.cov]], focus: { type: 'clause', id: k, from: via || null } });
      go('graph'); applyGraph(); renderPanel();
    }
  });
  document.getElementById('srcClose').addEventListener('click', () => closeSource(true));
  srcScrim.addEventListener('click', () => closeSource(true));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !srcPanel.hidden && !e.defaultPrevented) closeSource(true); });

  // hovering (or tabbing to) a citation shows the passage without leaving the answer
  const peek = document.getElementById('peek');
  let peekT = 0, peekFor = null;
  function showPeek(btn) {
    const k = btn.dataset.cite, c = D.clauses[k];
    if (!btn.isConnected || !c || !srcPanel.hidden && btn.classList.contains('on')) return;
    peekFor = btn;
    peek.innerHTML = `<p class="pk-s"><b>${esc(refOf(k))}</b> ${esc(D.docs[c.doc].title)} · หน้า ${esc(c.page)}</p><blockquote>${snippet(c)}</blockquote>`;
    peek.hidden = false; btn.setAttribute('aria-describedby', 'peek');
    const r = btn.getBoundingClientRect(), w = peek.offsetWidth, h = peek.offsetHeight;
    const y = r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8;
    peek.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px'; peek.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
  }
  function hidePeek() { clearTimeout(peekT); if (peekFor) peekFor.removeAttribute('aria-describedby'); peekFor = null; peek.hidden = true; }
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const b = e.target.closest('.cchip[data-cite]');
    if (b && b === peekFor || e.target.closest('#peek')) { clearTimeout(peekT); return; }   // the pointer may move into the preview
    clearTimeout(peekT);
    if (b) peekT = setTimeout(() => { hidePeek(); showPeek(b); }, 250);
    else if (peekFor) peekT = setTimeout(hidePeek, 160);
  });
  document.addEventListener('focusin', e => { const b = e.target.closest && e.target.closest('.cchip[data-cite]'); hidePeek(); if (b && b.matches(':focus-visible')) showPeek(b); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && peekFor) { hidePeek(); e.preventDefault(); } }, true);
  msgsEl.addEventListener('scroll', hidePeek, { passive: true });

  // ---------- tooltips: one styled tip for every [data-tip] control (hover after a pause, or keyboard focus) ----------
  const tipEl = document.getElementById('tip');
  let tipTimer = null, tipFor = null, tipHidAt = 0, lastPointerY = -1;
  function showTip(el) {
    if (!el.isConnected || !el.dataset.tip || document.body.classList.contains('aside-drag')) return;
    if (el.hasAttribute('data-tip-rail') && !isRail()) return;
    tipFor = el; tipEl.textContent = el.dataset.tip; tipEl.hidden = false;
    const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    let x, y;
    if (el.dataset.tipSide === 'right' || el.hasAttribute('data-tip-rail')) {
      x = r.right + 8; y = r.top + (r.height - h) / 2;
      if (x + w > innerWidth - 8) { x = r.left + r.width / 2 - w / 2; y = r.bottom + 6; }
    } else if (el.dataset.tipSide === 'left') {
      // controls on the window's right edge (the folded panel's rail, the panel's resize edge)
      // beside the pointer on a tall target such as the resize edge, else level with the control
      const py = lastPointerY >= r.top && lastPointerY <= r.bottom && r.height > 60 ? lastPointerY : r.top + r.height / 2;
      x = r.left - w - 8; y = py - h / 2;
    } else {
      x = r.left + r.width / 2 - w / 2; y = r.bottom + 6;
      if (y + h > innerHeight - 8) y = r.top - h - 6;
    }
    x = Math.max(8, Math.min(x, innerWidth - w - 8));
    tipEl.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }
  function hideTip() {
    clearTimeout(tipTimer); tipTimer = null;
    if (tipFor) tipHidAt = Date.now();
    tipFor = null; tipEl.hidden = true;
  }
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    lastPointerY = e.clientY;
    const el = e.target.closest('[data-tip]');
    if (el === tipFor) return;
    hideTip();
    // once one tip has shown, neighbouring ones follow without the pause
    if (el) tipTimer = setTimeout(() => showTip(el), Date.now() - tipHidAt < 500 ? 40 : 500);
  });
  document.addEventListener('pointerout', e => {
    const el = e.target.closest('[data-tip]');
    if (el && !(e.relatedTarget && el.contains(e.relatedTarget))) hideTip();
  });
  document.addEventListener('focusin', e => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    hideTip();
    if (el && el.matches(':focus-visible')) { lastPointerY = -1; showTip(el); }
  });
  document.addEventListener('focusout', hideTip);
  document.addEventListener('pointerdown', hideTip, true);
  document.addEventListener('scroll', hideTip, true);
  window.addEventListener('resize', hideTip);

  // assistant message: avatar, folded retrieval trace, graph facts, answer, source note + actions
  function aiMsg(opts) {
    const d = document.createElement('div'); d.className = 'm-ai';
    d.innerHTML = `<div class="ai-av" aria-hidden="true">${ICON.ai}</div><div class="ai-body">`
      + `<details class="trace${opts.live ? ' live' : ''}"><summary><span class="t-label">กำลังค้นข้อในกรมธรรม์…</span>${ICON.chev}</summary><div class="trace-in"></div></details>`
      + '<div class="facts" hidden></div>'
      + '<div class="ans"></div><div class="cmp" hidden></div>'
      + `<div class="ai-foot"><span class="src-tag">${esc(opts.note || '')}</span><div class="acts">`
      + `<button type="button" class="icon-btn act-copy" aria-label="คัดลอกคำตอบพร้อมแหล่งที่มา" data-tip="คัดลอกพร้อมแหล่งที่มา">${ICON.copy}</button>`
      + (opts.retry ? `<button type="button" class="icon-btn act-retry" aria-label="ถามคำถามนี้ใหม่" data-tip="ถามใหม่">${ICON.retry}</button>` : '')
      + '</div></div></div>';
    msgsEl.appendChild(d); msgsEl.classList.add('has-msgs'); scrollDown(true);
    const q = s => d.querySelector(s);
    return { el: d, body: q('.ai-body'), trace: q('.trace'), traceIn: q('.trace-in'), facts: q('.facts'), ans: q('.ans'), cmp: q('.cmp'), foot: q('.ai-foot'), t0: opts.live ? Date.now() : 0 };
  }
  const traceLabel = (m, t) => { m.trace.querySelector('.t-label').textContent = t; };
  function finishTrace(m) {
    if (!m.trace.classList.contains('live') && m.trace.dataset.done) return;
    const hits = m.traceIn.querySelectorAll('.hit').length, parts = [];
    if (hits) parts.push('ค้นเจอ ' + hits + ' ข้อที่เกี่ยวข้อง');
    m.trace.classList.remove('live'); m.trace.open = false; m.trace.dataset.done = '1';
    if (m.t0) parts.push(((Date.now() - m.t0) / 1000).toFixed(1) + ' วินาที');
    traceLabel(m, parts.length ? parts.join(' · ') : 'ขั้นตอนการค้น');
    if (!m.traceIn.textContent.trim()) m.trace.hidden = true;
  }
  // copy button: icon turns into a check for a moment
  function bindCopy(btn, getText, label) {
    const tip = btn.dataset.tip;
    btn.addEventListener('click', () => {
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(getText()).then(() => {
        hideTip();
        btn.innerHTML = ICON.check; btn.classList.add('done'); btn.setAttribute('aria-label', 'คัดลอกแล้ว'); btn.dataset.tip = 'คัดลอกแล้ว';
        setTimeout(() => { btn.innerHTML = ICON.copy; btn.classList.remove('done'); btn.setAttribute('aria-label', label); btn.dataset.tip = tip; }, 1600);
      }).catch(() => {});
    });
  }
  function bindActs(m, onRetry, onGraph) {
    if (onGraph) {
      const g = document.createElement('button');
      g.type = 'button'; g.className = 'icon-btn act-graph'; g.innerHTML = ICON.graph;
      g.setAttribute('aria-label', 'ดูเส้นทางคำตอบในแผนที่ความรู้'); g.dataset.tip = 'ดูเส้นทางในแผนที่';
      g.addEventListener('click', () => { closeSource(); if (isWide()) setLayout('graph', true); onGraph(); if (isMobile()) setScreen('graph'); });
      m.el.querySelector('.acts').prepend(g);
    }
    bindCopy(m.el.querySelector('.act-copy'), () => withRefs(m.raw || '', m.allowed), 'คัดลอกคำตอบพร้อมแหล่งที่มา');
    const rt = m.el.querySelector('.act-retry');
    if (rt) { if (onRetry) rt.addEventListener('click', onRetry); else rt.remove(); }
  }
  // an answer as plain text with numbered sources, for the clipboard and for exported chats
  function withRefs(text, allowed) {
    const seen = [], num = id => { const b = baseOf(id); if (!seen.some(x => baseOf(x) === b)) seen.push(id); return seen.findIndex(x => baseOf(x) === b) + 1; };
    const body = parseAnswer(text).body.replace(/\s*\[\[\s*([a-z0-9_]+)\s*\]\]/gi, (all, id) => citable(id, allowed) ? ' [' + num(id) + ']' : ' [ยืนยันแหล่งที่มาไม่ได้]')
      .replace(/\*\*/g, '').replace(/^#{1,4}\s+/gm, '').trim();
    return body + (seen.length ? '\n\nแหล่งที่มา\n' + seen.map((id, i) => `[${i + 1}] ${D.docs[D.clauses[id].doc].title} ${refOf(id)} หน้า ${D.clauses[id].page}`).join('\n') : '');
  }

  // everything under a finished answer: comparison table, unverified citations, questions back, sources, next steps.
  // x = { fx, asks, next, sit } as saved with the turn
  function finishAnswer(m, text, allowed, x) {
    m.raw = text; m.allowed = allowed; m.el._sit = x.sit;
    const ids = citesIn(parseAnswer(text).body), good = [...new Set(ids.filter(id => citable(id, allowed)).map(baseOf))], bad = ids.filter(id => !citable(id, allowed)).length;
    if (x.fx) drawTable(m, x.fx);
    if (bad) m.foot.insertAdjacentHTML('beforebegin', `<p class="cite-warn">${ICON.warn}<span>มี ${bad} จุดที่ยืนยันแหล่งที่มาไม่ได้ ตรวจกับกรมธรรม์ก่อนใช้ข้อความส่วนนั้น</span></p>`);
    const tag = m.foot.querySelector('.src-tag');
    if (good.length) {
      tag.insertAdjacentHTML('beforebegin', `<button type="button" class="src-btn">${icon('quote', 15)}แหล่งที่มา ${good.length} ข้อ</button>`);
      m.foot.querySelector('.src-btn').addEventListener('click', e => openSource(m.ans.querySelector('.cchip[data-cite]'), e.currentTarget, e.detail === 0));
    } else if (!tag.textContent) tag.textContent = 'ไม่มีข้ออ้างอิงในคำตอบนี้';
    if (x.asks && x.asks.length) drawAsks(m, x.asks);
    if (x.next && x.next.length) drawNext(m, x.next);
    return good.length;
  }

  // ---------- questions back: facts the rules still need, answered with a tap ----------
  // fault_not_driver is worded as a negative in the data ("ไม่ได้เกิดจากความประมาท ... ใช่ไหม"); ask who was at fault instead
  function asksOf(unsure) {
    const seen = new Map();
    walk.cells.forEach(x => (x.missing || []).slice(0, 2).forEach(q => { if (!unsure.includes(q.id) && !seen.has(q.id)) seen.set(q.id, { ...q, c: x.c }); }));
    return [...seen.values()].slice(0, 2).map(q => {
      const skip = ['ไม่แน่ใจ', { [q.id]: null }, 'ไม่แน่ใจ'];
      if (q.id === 'fault_not_driver') return q.c === 'nocp'
        ? { ask: 'เหตุครั้งนี้เกิดจากความประมาทของคนขับใช่ไหมคะ', opts: [['ใช่', { fault_not_driver: false }, 'เกิดจากความประมาทของคนขับ'], ['ไม่ใช่', { fault_not_driver: true }, 'ไม่ได้เกิดจากความประมาทของคนขับ'], skip] }
        : { ask: 'เหตุครั้งนี้ใครเป็นฝ่ายผิดคะ', opts: [['ฝ่ายเรา', { fault_ours: true }, 'เราเป็นฝ่ายผิด'], ['คู่กรณี (รู้ตัว)', { fault_theirs: true }, 'คู่กรณีเป็นฝ่ายผิด และรู้ตัวคู่กรณี'], skip] };
      const name = ST.short(q.name);
      return { ask: q.ask, opts: [['ใช่', { [q.id]: true }, name + ': ใช่'], ['ไม่ใช่', { [q.id]: false }, name + ': ไม่ใช่'], ['ไม่แน่ใจ', { [q.id]: null }, name + ': ไม่แน่ใจ']] };
    });
  }
  function drawAsks(m, asks) {
    const box = document.createElement('div'); box.className = 'asks';
    box.innerHTML = '<p class="asks-h">ตอบเพิ่มเพื่อให้สรุปผลได้</p>' + asks.map((q, i) => `<fieldset class="askq"><legend>${esc(q.ask)}</legend><div class="ask-o">${
      q.opts.map((o, j) => `<button type="button" class="chip" data-q="${i}" data-o="${j}" aria-pressed="false">${esc(o[0])}</button>`).join('')}</div></fieldset>`).join('')
      + (asks.length > 1 ? '<div class="fb-btns"><button type="button" class="btn primary" disabled>ส่งคำตอบ</button></div>' : '');
    const picked = asks.map(() => null), go = box.querySelector('.btn');
    const send = () => {
      const got = picked.map((j, i) => j === null ? null : asks[i].opts[j]).filter(Boolean);
      const clear = got.filter(o => Object.values(o[1])[0] !== null);
      ask((clear.length ? clear : got.slice(0, 1)).map(o => o[2]).join(' · '), { facts: Object.assign({}, ...got.map(o => o[1])) });
    };
    box.addEventListener('click', e => {
      const b = e.target.closest('.chip');
      if (!b || busy || !sample) return;
      const i = +b.dataset.q; picked[i] = +b.dataset.o;
      box.querySelectorAll(`.chip[data-q="${i}"]`).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      if (go) go.disabled = false; else send();
    });
    if (go) go.addEventListener('click', () => { if (!busy && sample) send(); });
    m.foot.before(box);
  }

  // ---------- follow-up questions under the latest answer: written by Claude (prompt.js NEXT), chosen by next.js ----------
  function drawNext(m, next) {
    const qs = next.map(x => Array.isArray(x) ? x : [x, x]);   // chats saved before next.js hold [label, question]
    const box = document.createElement('div'); box.className = 'next'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'ถามต่อ');
    box.innerHTML = qs.map(([l], i) => `<button type="button" class="chip" data-n="${i}">${icon('ask')}<span>${esc(l)}</span></button>`).join('');
    box.addEventListener('click', e => { const b = e.target.closest('.chip'); if (b && !busy && sample) ask(qs[+b.dataset.n][1]); });
    m.body.appendChild(box);
  }

  // ask again; when the turn is the latest one, replace it instead of stacking a duplicate
  function redo(text, nodes, inHistory, facts) {
    if (busy || !sample) return;
    nodes = nodes.filter(n => n && n.isConnected);
    if (nodes.length && nodes[nodes.length - 1] === msgsEl.lastElementChild) {
      nodes.forEach(n => n.remove());
      const h = history.length;
      if (inHistory && h >= 2 && history[h - 1].role === 'assistant' && history[h - 2].content === text) {
        history.splice(-2);
        dropLastTurn(text);
      }
    }
    ask(text, { facts });
  }

  // ---------- the user's own message: copy, or edit and ask again from that point ----------
  // pos.t = index of the turn in the saved chat, pos.h = index of its entry in `history`
  function userMsg(text, pos, given) {
    const d = document.createElement('div'); d.className = 'm-user';
    d.dataset.t = pos.t; d.dataset.h = pos.h;
    d.innerHTML = `<div class="u-bub">${esc(text)}</div><div class="u-acts">`
      + `<button type="button" class="icon-btn u-copy" aria-label="คัดลอกคำถาม" data-tip="คัดลอก">${ICON.copy}</button>`
      + (given ? '' : `<button type="button" class="icon-btn u-edit" aria-label="แก้คำถามแล้วถามใหม่" data-tip="แก้แล้วถามใหม่">${ICON.pencil}</button>`) + '</div>';
    bindCopy(d.querySelector('.u-copy'), () => text, 'คัดลอกคำถาม');
    if (!given) d.querySelector('.u-edit').addEventListener('click', () => editUser(d, text));
    msgsEl.appendChild(d); msgsEl.classList.add('has-msgs'); scrollDown(true);
    return d;
  }
  function editUser(d, text) {
    if (busy || !sample) return;
    msgsEl.querySelectorAll('.m-user.editing').forEach(x => x._cancel && x._cancel());
    const bub = d.querySelector('.u-bub'), acts = d.querySelector('.u-acts');
    const f = document.createElement('form'); f.className = 'u-editor';
    f.innerHTML = '<label class="sr" for="uEdit">แก้คำถาม</label><textarea id="uEdit" rows="1" maxlength="4000"></textarea>'
      + '<div class="fb-btns"><button type="button" class="btn ghost">ยกเลิก</button><button type="submit" class="btn primary">ส่ง</button></div>';
    const ta = f.querySelector('textarea'); ta.value = text;
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 240) + 'px'; };
    const cancel = () => { f.remove(); bub.hidden = false; acts.hidden = false; d.classList.remove('editing'); d._cancel = null; };
    d._cancel = cancel;
    bub.hidden = true; acts.hidden = true; d.classList.add('editing'); d.appendChild(f);
    fit(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.addEventListener('input', fit);
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); f.requestSubmit(); }
      else if (e.key === 'Escape') { e.stopPropagation(); cancel(); d.querySelector('.u-edit').focus(); }
    });
    f.querySelector('.ghost').addEventListener('click', () => { cancel(); d.querySelector('.u-edit').focus(); });
    f.addEventListener('submit', e => {
      e.preventDefault();
      const v = ta.value.trim();
      if (!v || busy || !sample) return;
      cutFrom(d);
      ask(v);
    });
  }
  // drop a turn and everything after it: from the thread, the model's context and the saved chat
  function cutFrom(userEl) {
    const t = +userEl.dataset.t, h = +userEl.dataset.h;
    let n = userEl;
    while (n) { const nx = n.nextElementSibling; if (n.matches('.m-user, .m-ai, .m-err')) n.remove(); n = nx; }
    if (history.length > h) history.length = h;
    if (cur && cur.turns.length > t) {
      cur.turns.length = t;
      if (!t) { chats = chats.filter(c => c !== cur); cur = null; }
      persist(); renderHistory(); syncTitle();
    }
    if (!msgsEl.querySelector('.m-user, .m-ai')) msgsEl.classList.remove('has-msgs');
    syncSit();
  }

  // ---------- answer feedback: thumbs, and a reason form on thumbs-down; logged by the server ----------
  const FB_REASONS = [['wrong_fact', 'ข้อมูลผิด'], ['off_topic', 'ไม่ตอบสิ่งที่ถาม'], ['bad_cite', 'อ้างข้อในกรมธรรม์ไม่ตรง'],
    ['incomplete', 'ตอบไม่ครบ'], ['unclear', 'เข้าใจยากหรือยาวเกินไป'], ['other', 'อื่น ๆ']];
  // records wait here until the server has them, so feedback given while it is down is not lost
  const FBQ = 'graphrag.fbqueue.v1';
  let fbQueue = [];
  try { fbQueue = JSON.parse(localStorage.getItem(FBQ) || '[]'); if (!Array.isArray(fbQueue)) fbQueue = []; } catch (e) { fbQueue = []; }
  const saveQueue = () => { try { localStorage.setItem(FBQ, JSON.stringify(fbQueue.slice(-200))); } catch (e) {} };
  let flushing = null;
  function flushFb() {
    if (flushing) return flushing;
    flushing = (async () => {
      while (fbQueue.length) {
        let r;
        try { r = await fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fbQueue[0]) }); }
        catch (e) { return false; }
        if (r.status >= 500) return false;
        if (!r.ok) console.warn('feedback rejected', r.status);   // a record the server refuses would block the queue forever
        fbQueue.shift(); saveQueue();
      }
      // everything is in: any "not saved yet" note left from an earlier failure is now stale
      document.querySelectorAll('.fb-status.warn').forEach(el => { el.classList.remove('warn', 'on'); el.textContent = ''; });
      return true;
    })().finally(() => { flushing = null; });
    return flushing;
  }
  const sendFb = rec => { fbQueue.push(rec); saveQueue(); return flushFb(); };
  window.addEventListener('online', () => { if (fbQueue.length) flushFb(); });
  if (fbQueue.length) flushFb();
  function routeSummary(q) {
    try {
      const r = route(q);
      return { plans: r.plans, covs: r.covs, topics: r.topics, events: r.events, factors: r.factors, flags: r.flags, qtype: r.qtype,
        oos: r.oos ? r.oos.id + (r.oos.partial ? ':partial' : ':full') : null, vehicle: r.vehicle ? r.vehicle.cars.map(c => c.id) : [] };
    } catch (e) { return null; }
  }
  function fbRecord(turn, chat, answer) {
    const fb = turn.fb || {};
    return { fb_id: turn.fid, chat_id: chat ? chat.id : null, kind: turn.k === 'preset' ? 'preset' : turn.note === NOTE_OOS ? 'oos' : 'llm',
      rating: fb.r || null, reasons: fb.reasons || [], comment: fb.comment || '',
      question: turn.q, answer, cited: [...new Set([...answer.matchAll(/\[\[\s*([a-z0-9_]+)\s*\]\]/gi)].map(x => x[1]))],
      facts: turn.facts || [], route: routeSummary(turn.q), model: turn.model || null, data_built: META.built || null, client_ts: new Date().toISOString() };
  }
  let fbSeq = 0;
  function bindFb(m, turn, answer) {
    if (!turn) return;
    const chat = cur;
    if (!turn.fid) { turn.fid = Date.now().toString(36) + Math.random().toString(36).slice(2, 8); persist(); }
    const acts = m.el.querySelector('.acts');
    acts.insertAdjacentHTML('beforeend', '<span class="sep" aria-hidden="true"></span>'
      + `<button type="button" class="icon-btn fb-btn fb-up" aria-pressed="false" aria-label="ตอบถูกและตรงคำถาม" data-tip="ตอบถูกและตรงคำถาม">${ICON.up}</button>`
      + `<button type="button" class="icon-btn fb-btn fb-down" aria-pressed="false" aria-label="ตอบไม่ถูกหรือไม่ตรงคำถาม" data-tip="ตอบไม่ถูกหรือไม่ตรง">${ICON.down}</button>`);
    const up = acts.querySelector('.fb-up'), dn = acts.querySelector('.fb-down');
    const status = document.createElement('p'); status.className = 'fb-status'; status.setAttribute('role', 'status');
    m.body.appendChild(status);
    let form = null;
    const sync = () => { const r = turn.fb && turn.fb.r; up.setAttribute('aria-pressed', r === 'up'); dn.setAttribute('aria-pressed', r === 'down'); };
    const say = html => { status.innerHTML = html; status.classList.toggle('on', !!html); };
    const commit = thanks => {
      persist();
      sendFb(fbRecord(turn, chat, answer)).then(ok => {
        if (!ok) { say(`${ICON.warn}<span>ยังบันทึกไม่ได้ เพราะเชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ระบบจะส่งให้อีกครั้งเอง</span>`); status.classList.add('warn'); return; }
        status.classList.remove('warn');
        if (!thanks) { say(''); return; }
        say(`${ICON.check}<span>บันทึกแล้ว ขอบคุณ</span><button type="button" class="linkbtn">แก้ไข</button>`);
        status.querySelector('.linkbtn').addEventListener('click', () => { say(''); openForm(); });
      });
    };
    function closeForm() { if (form) { form.remove(); form = null; } }
    function openForm() {
      closeForm(); say('');
      const fb = turn.fb || {}, id = 'fbh' + (++fbSeq);
      form = document.createElement('form'); form.className = 'fb-form';
      form.innerHTML = `<p class="fb-h" id="${id}">อะไรที่ไม่ถูกต้อง<span>เลือกได้หลายข้อ</span></p>`
        + `<div class="fb-chips" role="group" aria-labelledby="${id}">${FB_REASONS.map(([k, l]) => `<button type="button" class="chip" data-r="${k}" aria-pressed="${(fb.reasons || []).includes(k)}">${l}</button>`).join('')}</div>`
        + `<label class="sr" for="${id}t">รายละเอียด</label><textarea id="${id}t" rows="2" maxlength="2000" placeholder="ผิดตรงไหน หรือที่ถูกควรตอบว่าอะไร (ไม่บังคับ)"></textarea>`
        + '<div class="fb-btns"><button type="button" class="btn ghost">ข้าม</button><button type="submit" class="btn primary">ส่ง</button></div>';
      form.querySelector('textarea').value = fb.comment || '';
      form.querySelector('.fb-chips').addEventListener('click', e => {
        const c = e.target.closest('.chip'); if (c) c.setAttribute('aria-pressed', c.getAttribute('aria-pressed') !== 'true');
      });
      const skip = () => { closeForm(); dn.focus(); };
      form.querySelector('.ghost').addEventListener('click', skip);
      form.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); skip(); } });
      form.addEventListener('submit', e => {
        e.preventDefault();
        const reasons = [...form.querySelectorAll('.chip[aria-pressed="true"]')].map(c => c.dataset.r);
        turn.fb = { r: 'down', reasons, comment: form.querySelector('textarea').value.trim() };
        closeForm(); dn.focus(); commit(true);
      });
      status.before(form);
      form.querySelector('.chip').focus({ preventScroll: true });
      form.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    sync();
    up.addEventListener('click', () => {
      turn.fb = turn.fb && turn.fb.r === 'up' ? null : { r: 'up' };
      closeForm(); say(''); sync(); commit(false);
    });
    dn.addEventListener('click', () => {
      if (turn.fb && turn.fb.r === 'down') { turn.fb = null; closeForm(); say(''); sync(); commit(false); return; }
      turn.fb = { r: 'down' }; sync(); commit(false); openForm();   // the rating counts even if the form is skipped
    });
  }

  // ---------- chat history: kept in this browser only ----------
  const STORE = 'graphrag.chats.v1', MAX_CHATS = 50, UI_STORE = 'graphrag.ui.v1';
  const $ = id => document.getElementById(id);
  const asideEl = $('aside'), histEl = $('hist'), histList = $('histList'), historyBtn = $('historyBtn');
  const histQ = $('histQ'), histMenu = $('histMenu'), histScrim = $('histScrim'), histToggle = $('histToggle'), chatTitleEl = $('chatTitle'), crumbEl = $('crumb');
  let chats = [], cur = null, chatGen = 0, canStore = true;
  try { chats = JSON.parse(localStorage.getItem(STORE) || '[]'); if (!Array.isArray(chats)) chats = []; } catch (e) { chats = []; canStore = false; }
  // Saved chats are data, not markup: this page wrote them, but nothing proves it. A chat of the wrong shape is left out, an
  // odd id is replaced, and what is drawn from a turn is escaped where it is drawn (the trace goes through safeTrace)
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  chats = chats.filter(c => c && typeof c === 'object' && Array.isArray(c.turns) && c.turns.every(t => t && typeof t.q === 'string'));
  chats.forEach(c => { if (!/^[a-z0-9]{1,40}$/i.test(c.id)) c.id = newId(); c.title = String(c.title || 'แชทใหม่'); c.updated = +c.updated || 0; });
  let uiPrefs = {};
  try { uiPrefs = JSON.parse(localStorage.getItem(UI_STORE) || '{}') || {}; } catch (e) { uiPrefs = {}; }
  const saveUi = () => { try { localStorage.setItem(UI_STORE, JSON.stringify(uiPrefs)); } catch (e) {} };
  function persist() {
    // pinned chats are never the ones dropped to stay under the cap
    chats.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updated - a.updated);
    chats = chats.slice(0, Math.max(MAX_CHATS, chats.filter(c => c.pinned).length));
    if (!canStore) return;
    // if the browser's quota is full, give up the oldest conversations rather than the new one
    for (;;) {
      try { localStorage.setItem(STORE, JSON.stringify(chats)); return; }
      catch (e) { if (chats.length > 1) { chats.pop(); continue; } canStore = false; return; }
    }
  }
  function saveTurn(turn) {
    if (!cur) {
      cur = { id: newId(), title: quickTitle(turn.q), created: Date.now(), updated: 0, turns: [] };
      chats.unshift(cur);
    }
    cur.turns.push(turn); cur.updated = Date.now();
    persist(); renderHistory(); syncTitle(); syncHash(); syncSit();
    autoTitle(cur);
    return turn;
  }

  // ---------- chat titles: a short name at once, then a better one from Claude once the first answer is in ----------
  const wordSeg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
  // cut at a word boundary; Thai runs words together, so a plain slice would split one in half
  function clip(s, n) {
    if (s.length <= n) return s;
    if (!wordSeg) return s.slice(0, n).trim();
    let out = '';
    for (const { segment } of wordSeg.segment(s)) { if ((out + segment).length > n) break; out += segment; }
    return out.trim() || s.slice(0, n).trim();
  }
  // the question itself, minus greetings, polite endings and punctuation
  function quickTitle(q) {
    const raw = String(q || '').replace(/\s+/g, ' ').trim();
    const s = raw.replace(/^(สวัสดี(ครับ|ค่ะ|คะ)?|ขอ(สอบ)?ถาม(หน่อย)?(ครับ|ค่ะ|คะ)?|รบกวน(สอบ)?ถาม(ครับ|ค่ะ|คะ)?)\s*/u, '')
      .replace(/(\s|ครับ|คับ|ค่ะ|คะ|จ้า|จ้ะ|นะ|หน่อย|[?？!.…])+$/u, '');
    return clip(s || raw, 36) || 'แชทใหม่';
  }
  const TITLE_PROMPT = 'ตั้งชื่อแชทนี้เป็นภาษาไทยสั้น ๆ 2 ถึง 6 คำ ไม่เกิน 32 ตัวอักษร ให้อ่านแล้วรู้ทันทีว่าคุยเรื่องอะไร\n'
    + '- ถ้าคำถามระบุแผนหรือรถ ให้ใส่ไว้ เช่น "ชั้น 3", "ชั้น 2+", "EV ชั้น 1", "พ.ร.บ."\n'
    + '- ใส่เหตุการณ์หรือเรื่องหลักแบบกระชับ เช่น "ชนเสาไม่มีคู่กรณี", "น้ำท่วม", "เพื่อนยืมรถไปชน", "ยกเลิกกรมธรรม์"\n'
    + '- ตัวอย่างชื่อที่ดี: "ชั้น 3 ชนเสาไม่มีคู่กรณี", "ชั้น 2+ น้ำท่วม", "เมาแล้วขับชนคนอื่น", "EV เปลี่ยนแบตหลังชน"\n'
    + 'ห้ามมีคำลงท้าย เครื่องหมายคำถาม เครื่องหมายคำพูด หรือคำอธิบาย ตอบเป็นชื่ออย่างเดียวบรรทัดเดียว';
  function cleanTitle(t) {
    let s = String(t || '').split('\n').map(x => x.trim()).find(Boolean) || '';
    s = s.replace(/^(ชื่อ(แชท|หัวข้อ)?|หัวข้อ|title)\s*[:：]\s*/iu, '').replace(/[*_`#"“”'‘’«»]/g, '')
      .replace(/[\s?？!.。,:;]+$/u, '').trim();
    return s.length >= 2 ? clip(s, 40) : '';
  }
  // once per chat, unless the user named it; a chat that opened with a greeting waits for its first real question
  function autoTitle(c) {
    if (!sample || !c || c.named || c.titled) return;
    const t = c.turns.find(x => x.k === 'preset' || x.note !== NOTE_OOS);
    if (!t) return;
    c.titled = true;
    const ans = t.k === 'preset' ? ((D.questions.find(x => x.id === t.id) || {}).answer || '') : (t.a || '');
    const prompt = TITLE_PROMPT + '\n\nคำถาม: ' + t.q + '\n\nคำตอบ: ' + clip(ans.replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim(), 600);
    sample([{ role: 'user', content: prompt }], { effort: 'low', cache: false, modelTier: 'default' }).then(r => {
      const v = cleanTitle(r && r.text);
      // a rename in progress wins; so does one finished while we waited
      if (!v || c.named || !chats.includes(c) || document.querySelector('input.rename')) return;
      c.title = v; persist(); renderHistory(); syncTitle();
    }).catch(() => { c.titled = false; });
  }
  function dropLastTurn(q) {
    if (!cur || !cur.turns.length || cur.turns[cur.turns.length - 1].q !== q) return;
    cur.turns.pop();
    if (!cur.turns.length) { chats = chats.filter(c => c !== cur); cur = null; }
    persist(); renderHistory(); syncTitle(); syncSit();
  }

  // ---------- an unsent question waits in this browser, one per chat ----------
  const DRAFTS = 'graphrag.drafts.v1';
  let drafts = {};
  try { drafts = JSON.parse(localStorage.getItem(DRAFTS) || '{}') || {}; } catch (e) { drafts = {}; }
  let draftT = 0;
  const storeDrafts = () => { clearTimeout(draftT); draftT = 0; try { localStorage.setItem(DRAFTS, JSON.stringify(drafts)); } catch (e) {} };
  function saveDraft() {
    const k = cur ? cur.id : 'new';
    if (input.value.trim()) drafts[k] = input.value; else delete drafts[k];
    clearTimeout(draftT); draftT = setTimeout(storeDrafts, 300);
  }
  function loadDraft() { input.value = drafts[cur ? cur.id : 'new'] || ''; autosize(); syncSend(); }
  addEventListener('pagehide', () => { if (draftT) storeDrafts(); });

  // ---------- each chat has its own address (#c=id): reload, back and bookmarks return to it in this browser ----------
  function syncHash(push) {
    const h = cur ? '#c=' + cur.id : '';
    if (location.hash === h) return;
    window.history[push ? 'pushState' : 'replaceState'](null, '', location.pathname + location.search + h);
  }

  // ---------- the case being discussed: the next question is answered with it ----------
  let sit = ST.empty();
  // chats saved before this existed are read through once to work out where they stand
  function situationOf(c) {
    let S = ST.empty();
    (c ? c.turns : []).forEach(t => {
      if (!t.sit) {
        const R = route(t.q);
        if (t.k !== 'preset' && ((R.oos && !R.oos.partial) || (R.offtopic && !ST.asksAboutCase(S, R, t.q)))) t.sit = S;
        else t.sit = ST.merge(S, R, t.q, { facts: t.given }).next;
      }
      S = t.sit;
    });
    return S;
  }
  function syncSit() { sit = situationOf(cur); }
  const DAY = 864e5;
  function whenLabel(t) {
    const d = new Date(t), start = new Date(); start.setHours(0, 0, 0, 0);
    return t >= start.getTime() ? d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
  }
  function groupOf(t) {
    const start = new Date(); start.setHours(0, 0, 0, 0); const s = start.getTime();
    return t >= s ? 'วันนี้' : t >= s - DAY ? 'เมื่อวาน' : t >= s - 7 * DAY ? '7 วันที่ผ่านมา' : 'เก่ากว่านั้น';
  }
  const hl = (s, q) => {
    const i = s.toLowerCase().indexOf(q.toLowerCase());
    return i < 0 ? esc(s) : esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + q.length)) + '</mark>' + esc(s.slice(i + q.length));
  };
  const qSnippet = (s, q) => { const a = Math.max(0, s.toLowerCase().indexOf(q.toLowerCase()) - 14); return (a ? '…' : '') + s.slice(a, a + 80); };
  function itemHtml(c, inner) {
    const on = cur && cur.id === c.id;
    return `<li class="hist-item${on ? ' on' : ''}"><button type="button" class="hist-link" data-id="${esc(c.id)}"${on ? ' aria-current="page"' : ''}`
      + ` data-tip="${c.turns.length} คำถาม · ${whenLabel(c.updated)}" data-tip-side="right">${inner}</button>`
      + `<button type="button" class="icon-btn hist-more" data-more="${esc(c.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="ตัวเลือกของแชท ${esc(c.title)}">${ICON.more}</button></li>`;
  }
  function renderHistory() {
    closeMenu();
    const q = histQ.value.trim();
    if (q) {
      const res = chats.map(c => {
        if (c.title.toLowerCase().includes(q.toLowerCase())) return { c, hit: null };
        const t = c.turns.find(x => (x.q || '').toLowerCase().includes(q.toLowerCase()));
        return t ? { c, hit: t.q } : null;
      }).filter(Boolean);
      histList.innerHTML = res.length
        ? `<h3 class="hist-g">พบ ${res.length} แชท</h3><ul>` + res.map(({ c, hit }) => itemHtml(c, `<span class="hi-t">${hl(c.title, q)}</span>`
          + (hit ? `<span class="hi-s">${hl(qSnippet(hit, q), q)}</span>` : ''))).join('') + '</ul>'
        : `<p class="hist-empty">ไม่พบแชทที่มีคำว่า “${esc(q)}”</p>`;
      return;
    }
    if (!chats.length) {
      histList.innerHTML = `<p class="hist-empty">${canStore ? 'ยังไม่มีประวัติ คำถามที่ถามจะเก็บไว้ที่นี่' : 'เบราว์เซอร์นี้ไม่อนุญาตให้เก็บประวัติ แชทยังใช้ได้ตามปกติ'}</p>`;
      return;
    }
    let html = '', g = null;
    [...chats.filter(c => c.pinned), ...chats.filter(c => !c.pinned).sort((a, b) => b.updated - a.updated)].forEach(c => {
      const gg = c.pinned ? 'ปักหมุด' : groupOf(c.updated);
      if (gg !== g) { html += (g ? '</ul>' : '') + `<h3 class="hist-g">${gg}</h3><ul>`; g = gg; }
      html += itemHtml(c, `<span class="hi-t">${esc(c.title)}</span>`);
    });
    histList.innerHTML = html + '</ul>';
  }
  // the open chat's name, after the app name in the top bar (chat-only mode); it opens the same menu as the row's three-dot button
  function syncTitle() {
    crumbEl.hidden = !cur;
    chatTitleEl.querySelector('.ct-t').textContent = cur ? cur.title : '';
    chatTitleEl.setAttribute('aria-label', cur ? 'ตัวเลือกของแชท ' + cur.title : '');
  }
  function resetThread() {
    msgsEl.querySelectorAll('.m-user, .m-ai, .m-err').forEach(n => n.remove());
    msgsEl.classList.remove('has-msgs');
    stick = true; lastAuto = 0; toBottom.hidden = true; msgsEl.scrollTop = 0;
    history.length = 0;
    closeSource(); notice('');
  }
  function newChat() {
    if (busy) busy.abort();
    chatGen++; cur = null;
    resetThread(); renderHistory(); syncTitle(); syncHash(true); syncSit(); loadDraft(); closeSheet(); showTab('chat');
    if (sample && !isMobile()) input.focus();
  }
  // rebuild a saved conversation; the model's context comes back with it so the chat can continue
  function openChat(id) {
    const c = chats.find(x => x.id === id);
    if (!c) return;
    if (busy) busy.abort();
    chatGen++; resetThread(); cur = c;
    c.turns.forEach((t, i) => {
      if (t.k === 'preset') {
        const q = D.questions.find(x => x.id === t.id);
        if (!q) return;
        const { m, txt } = presetTurn(q, { t: i, h: history.length });
        history.push({ role: 'user', content: q.label }, { role: 'assistant', content: txt });
        bindFb(m, t, txt);
      } else {
        restoreTurn(t, i);
        history.push({ role: 'user', content: t.q }, { role: 'assistant', content: t.a });
      }
    });
    renderHistory(); syncTitle(); syncHash(true); syncSit(); loadDraft(); closeSheet(); showTab('chat');
    scrollDown(true);
    // chats saved before titles were generated get a short one the first time they are opened
    autoTitle(c);
  }
  // a saved trace is rebuilt from the few elements a trace is made of; anything else in it is dropped. DOMParser neither runs
  // scripts nor loads anything
  const TRACE_TAGS = new Set(['DIV', 'SPAN', 'BUTTON', 'OL', 'LI']);
  function safeTrace(html) {
    const copy = (from, to) => { from.childNodes.forEach(n => {
      if (n.nodeType === Node.TEXT_NODE) { to.append(n.data); return; }
      if (n.nodeType !== Node.ELEMENT_NODE || !TRACE_TAGS.has(n.tagName)) return;
      const el = document.createElement(n.tagName), cls = (n.getAttribute('class') || '').replace(/[^\w -]/g, ''), k = n.getAttribute('data-cite');
      if (cls) el.className = cls;
      if (n.tagName === 'BUTTON') el.type = 'button';
      if (k && Object.hasOwn(D.clauses, k)) el.dataset.cite = k;
      if (n.getAttribute('aria-hidden') === 'true') el.setAttribute('aria-hidden', 'true');
      to.append(copy(n, el));
    }); return to; };
    return copy(new DOMParser().parseFromString(String(html || ''), 'text/html').body, document.createDocumentFragment());
  }
  function restoreTurn(t, i) {
    const userEl = userMsg(t.q, { t: i, h: history.length }, t.given);
    const m = aiMsg({ retry: true, note: t.note ? NOTE_SHOWN : '' });
    // traces saved by earlier versions name the search method; that part now shows only with the technical details
    m.traceIn.replaceChildren(safeTrace(String(t.trace || '').replace(/ค้นข้อความ \(BM25\) คำค้น: ([^<]*)/, 'ข้อที่เกี่ยวข้อง<span class="tech-on"> ค้นด้วย BM25 คำค้น: $1</span>')));
    // before the rules' result was shown here, a turn kept only the plan's general status
    const fx = t.fx || { cap: 'สถานะทั่วไปของแผน', items: t.facts || [], table: null, carried: [] };
    drawFacts(m, fx);
    const allowed = new Set(t.allowed || []);
    renderAnswer(m.ans, t.a, allowed);
    m.trace.dataset.done = '1'; traceLabel(m, (t.tl || 'ขั้นตอนการค้น').replace(/ค้นพบ (\d+) ข้อ(?!ที่)/, 'ค้นเจอ $1 ข้อที่เกี่ยวข้อง').replace(/ · เดินกราฟ \d+ ขั้น/, ''));
    if (!m.traceIn.textContent.trim()) m.trace.hidden = true;
    finishAnswer(m, t.a, allowed, { fx, asks: t.asks, next: t.next, sit: t.sit });
    bindActs(m, () => redo(t.q, [userEl, m.el], true, t.given), t.path ? () => { chatTrace = t.path; traceSeq++; runQuestion(t.path); } : null);
    bindFb(m, t, t.a);
  }
  function deleteChat(id) {
    chats = chats.filter(c => c.id !== id);
    persist();
    delete drafts[id]; storeDrafts();
    if (cur && cur.id === id) { if (busy) busy.abort(); chatGen++; cur = null; resetThread(); syncHash(); syncSit(); loadDraft(); }
    renderHistory(); syncTitle();
  }
  // one chat as a Markdown file: questions, answers and the sources each answer cites
  function exportChat(c) {
    const md = ['# ' + c.title, '', 'ส่งออกเมื่อ ' + new Date().toLocaleString('th-TH', { dateStyle: 'long', timeStyle: 'short' }) + ' คำตอบเรียบเรียงโดย AI อาจผิดพลาดได้ ตรวจสอบกับข้อในกรมธรรม์ที่อ้างอิงทุกครั้ง'];
    c.turns.forEach(t => {
      const q = t.k === 'preset' ? D.questions.find(x => x.id === t.id) : null;
      const a = t.k === 'preset' ? (q ? presetText(q) : '') : t.a, allowed = t.k === 'preset' ? null : new Set(t.allowed || []);
      md.push('', '## ' + t.q, '');
      if (t.fx && t.fx.items.length) md.push(t.fx.cap + ': ' + t.fx.items.map(f => f.t + ' = ' + f.v).join(', '), '');
      md.push(withRefs(a, allowed));
    });
    const url = URL.createObjectURL(new Blob([md.join('\n') + '\n'], { type: 'text/markdown;charset=utf-8' })), a = document.createElement('a');
    a.href = url; a.download = (c.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'แชท') + '.md';
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // rename in place: the row (or the title above the thread) becomes a text field
  function startRename(c, host) {
    if (!host) return;
    const inp = document.createElement('input');
    inp.className = 'rename'; inp.value = c.title; inp.maxLength = 120; inp.setAttribute('aria-label', 'ชื่อแชท');
    let done = false;
    const finish = save => {
      if (done) return; done = true;
      const v = inp.value.trim();
      if (save && v && v !== c.title) { c.title = v; c.named = true; persist(); }
      const wasTitle = host === chatTitleEl;
      inp.replaceWith(host); renderHistory(); syncTitle();
      const back = wasTitle ? chatTitleEl : histList.querySelector(`.hist-link[data-id="${c.id}"]`);
      if (back) back.focus();
    };
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
    host.replaceWith(inp);
    inp.focus(); inp.select();
  }
  chatTitleEl.addEventListener('click', () => { if (cur) openMenu(chatTitleEl); });

  // the three-dot menu of a chat row: pin, rename, delete (delete asks a second click)
  let menuChat = null, menuBtn = null;
  function openMenu(btn) {
    if (menuBtn === btn) { closeMenu(true); return; }
    closeMenu();
    const c = btn === chatTitleEl ? cur : chats.find(x => x.id === btn.dataset.more);
    if (!c) return;
    menuChat = c; menuBtn = btn;
    btn.setAttribute('aria-expanded', 'true');
    if (btn.closest('.hist-item')) btn.closest('.hist-item').classList.add('menu-on');
    const pin = histMenu.querySelector('[data-act="pin"]');
    pin.querySelector('.i').outerHTML = c.pinned ? ICON.unpin : ICON.pin;
    pin.querySelector('.mi-l').textContent = c.pinned ? 'เลิกปักหมุด' : 'ปักหมุด';
    const del = histMenu.querySelector('[data-act="delete"]');
    del.classList.remove('confirm'); del.querySelector('.mi-l').textContent = 'ลบ';
    histMenu.hidden = false;
    const r = btn.getBoundingClientRect(), w = histMenu.offsetWidth, h = histMenu.offsetHeight;
    let top = r.bottom + 4;
    if (top + h > innerHeight - 8) top = r.top - h - 4;
    histMenu.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    histMenu.style.top = Math.max(8, top) + 'px';
    histMenu.querySelector('.menu-item').focus();
  }
  function closeMenu(refocus) {
    if (histMenu.hidden) return;
    histMenu.hidden = true;
    const btn = menuBtn; menuChat = null; menuBtn = null;
    if (btn) { btn.setAttribute('aria-expanded', 'false'); const it = btn.closest('.hist-item'); if (it) it.classList.remove('menu-on'); if (refocus && btn.isConnected) btn.focus(); }
  }
  histMenu.addEventListener('click', e => {
    const it = e.target.closest('[data-act]'); if (!it || !menuChat) return;
    const c = menuChat, fromTitle = menuBtn === chatTitleEl;
    const row = () => histList.querySelector(`.hist-link[data-id="${c.id}"]`);
    if (it.dataset.act === 'pin') {
      c.pinned = !c.pinned; persist(); renderHistory();
      const l = fromTitle ? chatTitleEl : row(); if (l) l.focus();
    } else if (it.dataset.act === 'export') {
      closeMenu(true); exportChat(c);
    } else if (it.dataset.act === 'rename') {
      closeMenu(); startRename(c, fromTitle ? chatTitleEl : row());
    } else if (!it.classList.contains('confirm')) {
      it.classList.add('confirm'); it.querySelector('.mi-l').textContent = 'กดอีกครั้งเพื่อลบ';
    } else {
      closeMenu(); deleteChat(c.id);
      (fromTitle && sample ? input : histList.querySelector('.hist-link') || histQ).focus();
    }
  });
  histMenu.addEventListener('keydown', e => {
    const items = [...histMenu.querySelectorAll('.menu-item')], i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
    else if (e.key === 'Tab') closeMenu();
  });
  document.addEventListener('pointerdown', e => { if (!histMenu.hidden && !e.target.closest('#histMenu, .hist-more, #chatTitle')) closeMenu(); });
  histList.addEventListener('scroll', () => closeMenu(), { passive: true });

  // ---------- model picker: the server's list (GET /api/health, via claude-local.js); the choice is kept in uiPrefs ----------
  // Chats keep plain-text history, so switching models mid-chat is safe. The chat title keeps the server default.
  const modelBtn = $('modelBtn'), modelMenu = $('modelMenu'), modelLbl = $('modelLbl');
  let models = [], curModel = null;
  function setModel(id, save) {
    const m = models.find(x => x.id === id) || models[0];
    if (!m) return;
    curModel = m.id; modelLbl.textContent = m.label || m.id;
    modelBtn.setAttribute('aria-label', 'โมเดล ' + (m.label || m.id) + ' เปลี่ยนได้');
    modelBtn.dataset.tip = m.note ? (m.label || m.id) + ' · ' + m.note : 'เลือกโมเดล';
    modelMenu.querySelectorAll('[data-model]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.model === curModel)));
    if (save) { uiPrefs.model = curModel; saveUi(); }
  }
  function setupModels(info) {
    models = info && Array.isArray(info.list) ? info.list.filter(m => m && typeof m.id === 'string') : [];
    modelBtn.hidden = models.length < 2;
    if (!models.length) { curModel = null; return; }
    modelMenu.innerHTML = models.map(m => `<button type="button" role="menuitemradio" aria-checked="false" class="menu-item" data-model="${esc(m.id)}">`
      + `<span class="mm-t"><span class="mm-l">${esc(m.label || m.id)}</span>${m.note ? `<span class="mm-n">${esc(m.note)}</span>` : ''}</span>`
      + `<span class="mm-c">${ICON.check}</span></button>`).join('');
    setModel(models.some(m => m.id === uiPrefs.model) ? uiPrefs.model : info.default, false);
  }
  function openModels() {
    hideTip(); closeMenu();
    modelMenu.hidden = false; modelBtn.setAttribute('aria-expanded', 'true');
    // above the button (the composer sits at the bottom), right edges aligned; below it only when there is no room
    const r = modelBtn.getBoundingClientRect(), w = modelMenu.offsetWidth, h = modelMenu.offsetHeight;
    let top = r.top - h - 6;
    if (top < 8) top = r.bottom + 6;
    modelMenu.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
    modelMenu.style.top = top + 'px';
    (modelMenu.querySelector('[aria-checked="true"]') || modelMenu.querySelector('.menu-item')).focus();
  }
  function closeModels(refocus) {
    if (modelMenu.hidden) return;
    modelMenu.hidden = true; modelBtn.setAttribute('aria-expanded', 'false');
    if (refocus) modelBtn.focus();
  }
  modelBtn.addEventListener('click', () => (modelMenu.hidden ? openModels() : closeModels(true)));
  modelMenu.addEventListener('click', e => {
    const it = e.target.closest('[data-model]'); if (!it) return;
    setModel(it.dataset.model, true); closeModels(); input.focus();
  });
  modelMenu.addEventListener('keydown', e => {
    const items = [...modelMenu.querySelectorAll('.menu-item')], i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeModels(true); }
    else if (e.key === 'Tab') closeModels();
  });
  document.addEventListener('pointerdown', e => { if (!modelMenu.hidden && !e.target.closest('#modelMenu, #modelBtn')) closeModels(); });
  addEventListener('resize', () => closeModels());

  histList.addEventListener('click', e => {
    const more = e.target.closest('.hist-more');
    if (more) { hideTip(); openMenu(more); return; }
    const link = e.target.closest('.hist-link');
    if (link) openChat(link.dataset.id);
  });
  // arrow keys walk the rows; from the first row, up goes back to the search field
  histList.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const links = [...histList.querySelectorAll('.hist-link')], i = links.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    if (e.key === 'ArrowUp' && i === 0) histQ.focus(); else if (links[i + (e.key === 'ArrowDown' ? 1 : -1)]) links[i + (e.key === 'ArrowDown' ? 1 : -1)].focus();
  });
  histQ.addEventListener('input', renderHistory);
  histQ.addEventListener('keydown', e => {
    const first = histList.querySelector('.hist-link');
    if (e.key === 'ArrowDown' && first) { e.preventDefault(); first.focus(); }
    else if (e.key === 'Enter' && first && histQ.value.trim()) { e.preventDefault(); openChat(first.dataset.id); }
    else if (e.key === 'Escape' && histQ.value) { e.stopPropagation(); histQ.value = ''; renderHistory(); }
  });
  histQ.closest('.hist-find').addEventListener('click', e => {
    if (!isRail()) return;
    e.preventDefault(); setRail(false); histQ.focus();
  });

  // where the list lives: a panel that slides out beside the chat panel, over the matrix/graph (split view);
  // a sidebar that folds to a rail (chat-only mode); a sheet from the left with a scrim (phones)
  const isWide = () => document.body.classList.contains('chat-wide');
  const isRail = () => isWide() && document.body.classList.contains('hist-rail');
  const mHist = $('mHist');
  function syncHistBtns() {
    const open = asideEl.classList.contains('hist-shown');
    historyBtn.setAttribute('aria-expanded', String(open)); mHist.setAttribute('aria-expanded', String(open));
    const lbl = open ? 'ซ่อนประวัติแชท' : 'แสดงประวัติแชท';
    historyBtn.setAttribute('aria-label', lbl); historyBtn.dataset.tip = lbl;
  }
  function setRail(on) {
    document.body.classList.toggle('hist-rail', on);
    uiPrefs.rail = on; saveUi();
    histToggle.setAttribute('aria-expanded', String(!on));
    const lbl = on ? 'กางแถบประวัติแชท' : 'พับแถบประวัติแชท';
    histToggle.setAttribute('aria-label', lbl); histToggle.dataset.tip = on ? 'กางแถบ' : 'พับแถบ';
    hideTip(); closeMenu();
  }
  setRail(!!uiPrefs.rail);
  histToggle.addEventListener('click', () => setRail(!document.body.classList.contains('hist-rail')));
  // quiet: restore the panel without moving focus; keep: hide it without forgetting that the user wants it open
  function openHist(focusSearch, quiet) {
    if (isWide()) { if (isRail()) setRail(false); }
    else {
      asideEl.classList.add('hist-shown'); histScrim.hidden = !isMobile();
      if (!isMobile() && !quiet) { uiPrefs.hist = true; saveUi(); }
      syncHistBtns();
    }
    if (quiet) return;
    const first = histList.querySelector('[aria-current="page"]') || histList.querySelector('.hist-link') || $('histNew');
    (focusSearch ? histQ : first).focus({ preventScroll: true });
  }
  function closeHist(refocus, keep) {
    closeMenu();
    if (!asideEl.classList.contains('hist-shown')) return;
    asideEl.classList.remove('hist-shown'); histScrim.hidden = true;
    if (!isMobile() && !keep) { uiPrefs.hist = false; saveUi(); }
    syncHistBtns();
    if (refocus) (isMobile() ? mHist : historyBtn).focus();
  }
  // picking or starting a chat closes the phone sheet; the panel beside the chat stays until it is put away
  function closeSheet() { if (isMobile()) closeHist(); }
  const toggleHist = () => asideEl.classList.contains('hist-shown') ? closeHist(true) : openHist();
  historyBtn.addEventListener('click', toggleHist);
  mHist.addEventListener('click', toggleHist);
  $('mNew').addEventListener('click', () => newChat());
  $('histClose').addEventListener('click', () => closeHist(true));
  if (uiPrefs.hist && !isMobile()) openHist(false, true);
  syncHistBtns();
  mqMobile.addEventListener('change', e => {
    if (e.matches) { closeHist(false, true); setScreen(chatPane.hidden ? 'ctx' : 'chat'); }
    else {
      if (uiPrefs.hist && !isWide()) openHist(false, true);
      if (view === 'graph') { cy.resize(); fitView(false); }
    }
  });
  histScrim.addEventListener('click', () => closeHist(true));
  $('histNew').addEventListener('click', newChat);
  histEl.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeHist(true); } });
  // on the small-screen sheet, a swipe to the left closes it
  let swipeX = null;
  histEl.addEventListener('touchstart', e => { swipeX = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  histEl.addEventListener('touchend', e => {
    if (swipeX !== null && e.changedTouches[0].clientX - swipeX < -60 && getComputedStyle(histEl).position === 'fixed') closeHist(true);
    swipeX = null;
  }, { passive: true });
  // shortcuts as in the well-known chat apps: Ctrl/Cmd+K search chats, Ctrl/Cmd+Shift+O new chat
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'k' && !e.shiftKey) { e.preventDefault(); showTab('chat'); openHist(true); }
    else if (k === 'o' && e.shiftKey) { e.preventDefault(); newChat(); }
  });
  renderHistory(); syncTitle();


  // ---------- answer path for the graph ----------
  function answerPaths(text) {
    const cited = [...new Set([...text.matchAll(/\[\[\s*([a-z0-9_]+)\s*\]\]/gi)].map(m => m[1]).filter(k => citable(k, okNow)))];
    const paths = [];
    walk.grants.forEach(([p, c]) => {
      const g = D.grants[p][c];
      let found = false;
      cited.forEach(k => {
        if (g.clauses.includes(k)) { paths.push([p, c, k]); found = true; }
        g.details.forEach(d => {
          const det = D.details[d];
          if (!det.clauses.includes(k)) return;
          found = true;
          if (det.exceptionOf && g.details.includes(det.exceptionOf)) paths.push([p, c, det.exceptionOf, d, k]);
          else paths.push([p, c, d, k]);
        });
      });
      if (!found) {
        const why = g.details.filter(d => D.details[d].kind === 'why');
        paths.push(why.length ? [p, c, why[0], ...D.details[why[0]].clauses.slice(0, 1)] : [p, c]);
      }
    });
    const seen = new Set(), uniq = xs => xs.filter(x => { const k = x.join('>'); if (seen.has(k)) return false; seen.add(k); return true; });
    const main = uniq(paths);
    // where the question entered: car -> plan, event -> coverage, factor -> a detail on the path (only what connects)
    const E = walk.entries || { cars: [], events: [], factors: [] };
    const plansOn = [...new Set(main.map(x => x[0]))], covsOn = [...new Set(main.map(x => x[1]))], detsOn = new Set(main.flatMap(x => x.slice(2)));
    const before = [...E.cars.flatMap(v => plansOn.map(p => ['en:veh:' + v, p])),
      ...E.events.flatMap(e => (D.events.find(x => x.id === e).covs || []).filter(c => covsOn.includes(c)).map(c => ['en:evt:' + e, c]))];
    const after = E.factors.flatMap(f => D.factors.find(x => x.id === f).details.filter(d => detsOn.has(d)).slice(0, 2).map(d => ['en:fac:' + f, d]));
    return { cited, paths: main.length ? [...uniq(before), ...main, ...uniq(after)] : main };
  }

  // ---------- preset (deterministic) answers for the demo buttons ----------
  function presetAnswer(q) {
    if (busy) busy.abort();
    showTab('chat');
    const { userEl, m, txt } = presetTurn(q, { t: cur ? cur.turns.length : 0, h: history.length });
    history.push({ role: 'user', content: q.label }, { role: 'assistant', content: txt });
    const R = route(q.label);
    bindFb(m, saveTurn({ k: 'preset', id: q.id, q: q.label, sit: ST.merge(null, { ...R, plans: [...new Set(q.grants.map(g => g[0]))], covs: [...new Set(q.grants.map(g => g[1]))] }, q.label).next }), txt);
    runQuestion(q);
    // the whole answer arrives at once: start reading from the question, not the end of the answer
    msgsEl.scrollTop = userEl.offsetTop - 16;
  }
  // builds the preset exchange in the thread; used for a fresh click and for restoring history
  function presetTurn(q, pos) {
    const userEl = userMsg(q.label, pos);
    // one plan and one coverage: the status is that of the case asked about, not the plan's in general
    const one = q.grants.length === 1, asked = { plans: [...new Set(q.grants.map(g => g[0]))], covs: [...new Set(q.grants.map(g => g[1]))] };
    const fx = { cap: one ? '' : 'สถานะทั่วไปของแผน', table: null, carried: [], items: q.grants.map(([p, c]) => ({ t: plan(p).name + ' / ' + ST.covName(c),
      ...(one ? { s: q.verdict, v: q.verdictLabel } : { s: D.grants[p][c].s, v: STATUS[D.grants[p][c].s] }) })) };
    const r = bm25(q.label, { docs: [...new Set(q.grants.map(g => plan(g[0]).doc))], top: 3 });
    markHits(r.hits);
    const m = aiMsg({ note: 'คำตอบที่เตรียมไว้ ไม่ได้ใช้ AI' });
    m.traceIn.innerHTML = `<div class="stage">ขั้นที่ 1 ค้นข้อความ</div>${hitsHtml(r)}<div class="stage">ขั้นที่ 2 เดินในกราฟจากแผนและเรื่องที่ถาม</div>${pathListHtml(q.paths)}`;
    drawFacts(m, fx);
    if (q.textOnly) m.traceIn.insertAdjacentHTML('beforeend', `<div class="stage">ถ้าใช้แค่การค้นข้อความ</div><p class="textonly">${esc(q.textOnly)}</p>`);
    const txt = presetText(q), allowed = new Set(q.cite);
    renderAnswer(m.ans, txt, allowed);
    finishTrace(m);
    finishAnswer(m, txt, allowed, { sit: asked, next: NX.pick(q.next, { ...ST.empty(), ...asked, q: q.label }, [q.label]) });
    bindActs(m, null, () => runQuestion(q));
    return { userEl, m, txt };
  }
  const presetText = q => q.answer + ' ' + q.cite.map(k => '[[' + k + ']]').join(' ') + (q.contrast ? '\n\n' + q.contrast : '');

  // ---------- ask ----------
  function syncSend() { sendBtn.disabled = !sample || (!busy && !input.value.trim()); }
  function setBusy(on) {
    input.disabled = !sample;
    sendBtn.classList.toggle('stop', on);
    sendBtn.setAttribute('aria-label', on ? 'หยุดตอบ' : 'ส่ง');
    sendBtn.dataset.tip = on ? 'หยุดตอบ' : 'ส่ง (Enter)';
    syncSend();
  }
  // composer grows with the text up to its max-height, then scrolls
  function autosize() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 200) + 'px';
    input.style.overflowY = input.scrollHeight > 200 ? 'auto' : 'hidden';
  }
  input.addEventListener('input', () => { autosize(); syncSend(); saveDraft(); });
  // ---------- page-side retrieval (works on every viewer, one Claude call) ----------
  // page-side retrieval: public/js/context.js builds the context; the hooks replay each step on screen
  function retrieve(text, carry) {
    const r = CX.build(text, UI, { carry });
    walk.entries = r.entries;
    return r;
  }

  let toolsOK = false;
  const ERR = {
    rate_limited: 'ถามถี่เกินไป หรือโควตาการใช้ Claude ของบัญชีคุณเต็มแล้ว รอสักครู่แล้วลองใหม่',
    not_granted: 'หน้านี้ยังไม่ได้รับอนุญาตให้ใช้ Claude (กดไม่อนุญาต หรือองค์กรไม่อนุญาต) รีเฟรชหน้าเพื่อให้ระบบถามอีกครั้ง ปุ่มคำถามตัวอย่างยังใช้ได้',
    sampling_disabled: 'บัญชีหรือองค์กรของคุณปิดการใช้ Claude จากหน้าเว็บแบบนี้ ปุ่มคำถามตัวอย่างยังใช้ได้',
    session_expired: 'เซสชันหมดอายุ กรุณาล็อกอิน claude.ai ใหม่แล้วรีเฟรชหน้า',
    capability_disabled: 'หน้าจอนี้ใช้ Claude ไม่ได้ ลองเปิดบน claude.ai ในเบราว์เซอร์',
    not_declared: 'หน้านี้ยังไม่ได้เปิดสิทธิ์ใช้ Claude',
    refused: 'Claude ไม่ตอบคำถามนี้ ลองถามใหม่ด้วยคำอื่น',
    cancelled: 'หยุดการตอบแล้ว',
    empty: 'Claude ส่งคำตอบว่างกลับมา จึงยังไม่มีคำตอบสำหรับคำถามนี้ ลองใหม่อีกครั้ง',
    auth_error: 'เซิร์ฟเวอร์ยังไม่มี API key ที่ใช้ได้ ตั้งค่า ANTHROPIC_API_KEY ในไฟล์ .env แล้วรัน npm start ใหม่',
    connection_error: 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจว่ายังรัน npm start อยู่',
    bad_request: 'คำขอไม่ถูกต้อง ดูรายละเอียดในหน้าต่างที่รันเซิร์ฟเวอร์'
  };
  const PERMANENT = ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'];

  // opt.facts: the message is an answer to a question the page asked (asksOf), and this is what it settles
  async function ask(text, opt) {
    text = text.trim();
    const given = (opt && opt.facts) || null;
    if (!text || !sample || busy) return;
    showTab('chat'); notice('');
    const userEl = userMsg(text, { t: cur ? cur.turns.length : 0, h: history.length }, given);
    const m = aiMsg({ live: true, retry: true });
    const ans = m.ans;
    m.el.classList.add('busy');
    walk = newWalk(m);
    walk.el = document.createElement('div'); walk.el.className = 'walk';
    m.traceIn.appendChild(walk.el);
    announce('กำลังค้นข้อในกรมธรรม์');
    // remember which chat this belongs to: switching chats mid-answer must not leak into the next one
    const gen = chatGen, userEntry = { role: 'user', content: text };
    history.push(userEntry);
    // B17: a question wholly outside the data gets the standard reply at once, without calling Claude
    const pre = route(text);
    if (!given && pre.oos && !pre.oos.partial) { answerOutOfScope(text, D.out_of_scope.find(x => x.id === pre.oos.id), userEl, m); return; }
    // nothing about insurance or cars: the graph and the matrix stay exactly as they are.
    // First message of a chat -> the standard reply; mid-conversation it may be a follow-up ("อธิบายเพิ่มหน่อย"),
    // so Claude answers from the conversation alone, without a new search and without moving the graph
    // Two exceptions ask about the case itself: an answer given by button, and "วงเงินเท่าไหร่" with the case known
    const offtopic = pre.offtopic && !given && !ST.asksAboutCase(sit, pre, text);
    const followUp = offtopic && history.some(h => h.role === 'assistant');
    if (offtopic && !followUp) { answerOutOfScope(text, OFF_TOPIC, userEl, m); return; }
    let msgs = history.slice(-8);
    while (msgs.length && msgs[0].role !== 'user') msgs = msgs.slice(1);
    // Claude still sees the last turns, so it may cite what they were given
    (cur ? cur.turns.slice(-4) : []).forEach(t => (t.allowed || (D.questions.find(q => q.id === t.id) || { cite: [] }).cite).forEach(k => walk.prior.add(k)));
    let ctx = { graph_facts: [] }, linked = false, carry = null;
    if (followUp) {
      walkStep('ข้อความนี้ไม่มีเรื่องประกันหรือรถ จึงไม่ค้นใหม่ ตอบจากบทสนทนาก่อนหน้า');
    } else {
      showView('graph');
      markHits([]);
      // the question, filled in with what the chat already established
      carry = ST.merge(sit, pre, text, { facts: given });
      // retrieval happens here in the page; Claude only writes the answer (one call, no tools needed)
      ({ ctx, linked } = retrieve(text, carry));
      drawFacts(m, factsOf(carry));
    }
    const agentic = !followUp && !linked && !ctx.graph_facts.length && toolsOK;
    const last = followUp
      ? PR.message({ text })
      : agentic
      ? PREAMBLE + '\n\nคำถามล่าสุดของผู้ใช้: ' + text
      : PR.message({ text, ctx, table: !!factsOf(carry).table });
    msgs = msgs.map((m, i) => i === msgs.length - 1 ? { role: 'user', content: last } : m);
    walk.live = agentic;
    if (agentic) walkStep('ไม่พบแผนหรือเรื่องในคำถาม ให้ AI ค้นต่อเอง');
    const nHits = m.traceIn.querySelectorAll('.hit').length;
    traceLabel(m, agentic ? 'กำลังค้นในแผนที่ความรู้…' : nHits ? 'กำลังเรียบเรียงคำตอบจาก ' + nHits + ' ข้อในกรมธรรม์…' : 'กำลังเรียบเรียงคำตอบ…');
    const again = () => redo(text, [userEl, m.el, errEl], true, given);
    let errEl = null, started = false;
    // text arrives dozens of times a second; draw at most every 80 ms
    let latest = '', paintT = 0;
    const paint = () => { paintT = 0; if (gen === chatGen) renderAnswer(ans, latest); };
    const stopPaint = () => { clearTimeout(paintT); paintT = 0; };
    const ac = new AbortController(); busy = ac; setBusy(true);
    try {
      const opts = { signal: ac.signal, cache: false, modelTier: 'default', model: curModel || undefined, onText: ({ text: t }) => {
        // the trace folds away as soon as the answer starts, like a finished thought
        if (!started && t && !/^Thinking/i.test(t)) { started = true; finishTrace(m); announce('กำลังตอบ'); }
        latest = PR.tidy(PR.cutNext(t, true)); if (!paintT) paintT = setTimeout(paint, 80);
      } };
      if (agentic) opts.tools = TOOLS;
      const res = await sample(msgs, opts);
      stopPaint();
      if (gen !== chatGen) return;
      const raw = res.text;   // with the line of follow-up questions, which is not part of the answer
      res.text = PR.tidy(PR.cutNext(raw));
      // a status pill with no words under it reads like an answer
      if (!res.text.trim()) throw Object.assign(new Error('empty answer'), { code: 'empty' });
      renderAnswer(ans, res.text);
      const says = role => history.filter(h => h.role === role).map(h => h.content);
      const q = carry ? { plans: carry.R.plans, covs: carry.R.covs, facts: carry.facts } : { plans: sit.plans, covs: sit.covs, facts: sit.facts };
      // an answer the AI looked up itself has no evidence bundle to compare with
      const checked = agentic ? null : checkAnswer({ text: res.text, ctx: followUp ? null : ctx, ...q, ok: okNow, asked: says('user'), prior: says('assistant') });
      history.push({ role: 'assistant', content: res.text });
      const { cited, paths } = answerPaths(res.text);
      let pathQ = null;
      if (paths.length) {
        const { body } = parseAnswer(res.text);
        const sts = [...new Map([...walk.cells.values()].map(statusOf).map(x => [x[1], x])).values()];
        traceSeq++;
        chatTrace = { id: 'chat', label: text, verdict: sts.length === 1 ? sts[0][0] : 'K', verdictLabel: sts.length === 1 ? sts[0][1] : 'ต่างกันตามเรื่อง',
          answer: body.replace(/\[\[[^\]]*\]\]/g, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim(), contrast: null,
          grants: [...new Set(paths.filter(x => !String(x[0]).startsWith('en:')).map(x => x[0] + '|' + x[1]))].map(k => k.split('|')), paths, cite: cited };
        m.traceIn.insertAdjacentHTML('beforeend', '<div class="stage">เส้นทางคำตอบในกราฟ</div>' + pathListHtml(paths));
        pathQ = chatTrace;
        runQuestion(chatTrace);
      }
      bindActs(m, again, pathQ ? () => { chatTrace = pathQ; traceSeq++; runQuestion(pathQ); } : null);
      finishTrace(m);
      const fx = followUp ? { cap: '', items: [], table: null, carried: [] } : factsOf(carry), asks = carry ? asksOf(carry.unsure) : [];
      const next = asks.length ? [] : NX.pick(PR.nextLines(raw), carry ? carry.next : sit, says('user'));
      const allowed = new Set([...walk.allowed, ...cited]), about = carry ? carry.next : sit;
      if (agentic) drawFacts(m, fx);
      const n = finishAnswer(m, res.text, allowed, { fx, asks, next, sit: about });
      announce(n ? 'ได้คำตอบแล้ว มีแหล่งที่มา ' + n + ' ข้อ' : 'ได้คำตอบแล้ว');
      scrollDown();
      bindFb(m, saveTurn({ k: 'llm', q: text, a: res.text, given: given || undefined, model: res.model || curModel || undefined, allowed: [...allowed], tl: m.trace.querySelector('.t-label').textContent,
        facts: fx.items, fx, asks, next, sit: about, trace: m.traceIn.innerHTML, path: pathQ }), res.text);
      logCheck(checked, q, res.model);
    } catch (e) {
      stopPaint();
      const hi = history.lastIndexOf(userEntry);
      if (hi >= 0) history.splice(hi, 1);
      if (gen !== chatGen) return;
      const code = e && e.code ? e.code : 'upstream_error';
      const permanent = PERMANENT.includes(code);
      if (e && e.text) { renderAnswer(ans, e.text); m.raw = e.text; m.allowed = new Set([...walk.allowed, ...walk.prior]); bindActs(m, permanent ? null : () => redo(text, [userEl, m.el, errEl], false, given)); }
      else m.el.remove();
      // stopping is the reader's own choice, not a failure
      const stopped = code === 'cancelled';
      errEl = addMsg(stopped ? 'm-err quiet' : 'm-err', `${stopped ? '' : ICON.warn}<div><div>${esc((ERR[code] || 'ตอบไม่สำเร็จ ลองใหม่อีกครั้ง') + (stopped ? '' : ' (รหัส: ' + code + ')'))}</div>${permanent ? '' : '<button type="button" class="linkbtn err-retry">ลองอีกครั้ง</button>'}</div>`);
      if (stopped) announce('หยุดการตอบแล้ว'); else errEl.setAttribute('role', 'alert');
      const rb = errEl.querySelector('.err-retry');
      if (rb) rb.addEventListener('click', () => redo(text, [userEl, m.el, errEl], false, given));
      if (permanent) { sample = null; document.body.classList.add('ai-off'); setOff(ERR[code] || 'ช่องพิมพ์ใช้ Claude ไม่ได้ในหน้าจอนี้ ปุ่มคำถามตัวอย่างยังใช้ได้'); }
    } finally {
      finishTrace(m);
      m.el.classList.remove('busy');
      busy = null; setBusy(false);
      backToInput();
    }
  }
  // NOTE_OOS marks these turns in saved chats and in the feedback log; NOTE_SHOWN is what the reader sees
  const NOTE_OOS = 'คำตอบมาตรฐานสำหรับคำถามนอกขอบเขตข้อมูล ไม่ใช้ LLM', NOTE_SHOWN = 'คำตอบมาตรฐาน ไม่ได้ใช้ AI';
  const OFF_TOPIC = { id: 'off_topic', name: 'ไม่เกี่ยวกับประกันรถยนต์',
    reply: 'ดิฉันตอบได้เฉพาะเรื่องความคุ้มครองประกันรถยนต์ (ประเภท 1 ถึง 5 รถยนต์ไฟฟ้า และ พ.ร.บ.) จากเงื่อนไขกรมธรรม์ค่ะ\n\nลองถามแบบนี้ได้นะคะ เช่น "ชั้น 3 ชนเสาเองคุ้มครองไหม" หรือ "เพื่อนยืมรถไปขับแล้วชน ประกันจ่ายไหม"' };
  // ---------- checking the finished answer against its evidence and the rules (check.js). Logged only, not shown ----------
  function checkAnswer(a) {
    try { return CK.check(a); } catch (e) { console.warn('check', e); return null; }   // never in the way of the answer
  }
  // The log says what was found and in which chat, not what was asked or answered: the chats stay in this browser
  function logCheck(res, q, model) {
    if (!cur) return;
    fetch('/api/checks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: cur.id, turn: cur.turns.length,
      model: model || null, plans: q.plans, covs: q.covs, skipped: !res, flags: res ? res.flags : [], cited: res ? res.cited : 0, numbers: res ? res.numbers : 0 }) }).catch(() => {});
  }

  // a question answered with a fixed reply (wholly out of scope, or not about insurance at all): no Claude call, no graph
  function answerOutOfScope(text, row, userEl, m) {
    walkStep(row === OFF_TOPIC ? 'ข้อความนี้ไม่เกี่ยวกับประกันรถยนต์' : 'คำถามนอกขอบเขตข้อมูล: ' + row.name);
    m.foot.querySelector('.src-tag').textContent = NOTE_SHOWN;
    renderAnswer(m.ans, row.reply, new Set()); finishAnswer(m, row.reply, new Set(), {}); announce('ได้คำตอบแล้ว');
    history.push({ role: 'assistant', content: row.reply });
    finishTrace(m);
    m.el.classList.remove('busy');
    bindActs(m, () => redo(text, [userEl, m.el], true));
    bindFb(m, saveTurn({ k: 'llm', q: text, a: row.reply, sit, allowed: [], tl: m.trace.querySelector('.t-label').textContent, facts: [],
      trace: m.traceIn.innerHTML, path: null, note: NOTE_OOS }), row.reply);
    backToInput();
  }
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (busy) { busy.abort(); return; }
    if (!sample || !input.value.trim()) return;
    const t = input.value; input.value = ''; autosize(); saveDraft(); ask(t);
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) form.requestSubmit(); }
  });
  // after an answer the cursor returns to the message box, unless the reader is doing something else (or is on a phone,
  // where it would raise the keyboard over the answer)
  function backToInput() {
    const sel = getSelection(), a = document.activeElement;
    if (sample && !isMobile() && (!a || a === document.body) && (!sel || sel.isCollapsed)) input.focus({ preventScroll: true });
  }
  document.getElementById('clearChat').addEventListener('click', newChat);
  // chat-only mode: hide the matrix/graph, history becomes a sidebar, the thread gets a centred reading column
  const expandBtn = document.getElementById('expandChat');
  expandBtn.addEventListener('click', () => setLayout(isWide() ? view : 'chat'));
  // chat-only mode exists only above phone width; leaving that width drops back to the normal layout
  mqMobile.addEventListener('change', e => {
    closeSource();
    if (e.matches) { if (isWide()) setWide(false); } else setLayout(uiPrefs.layout || 'chat', true);
  });
  function setWide(on) {
    // chat-only mode has its own sidebar; back in split view the slide-out panel returns if it was left open
    if (on) closeHist(false, true);
    document.body.classList.toggle('chat-wide', on);
    if (!on && uiPrefs.hist && !isMobile()) openHist(false, true);
    expandBtn.setAttribute('aria-pressed', on);
    const lbl = on ? 'ย่อแชท แสดงตารางและแผนที่ความรู้' : 'ขยายแชทเต็มจอ';
    expandBtn.setAttribute('aria-label', lbl); expandBtn.dataset.tip = lbl;
    hideTip(); closeSource(); syncTitle(); syncViews();
    if (!on) { mxMore(); if (view === 'graph') { cy.resize(); fitView(false); } }
    scrollDown();
  }

  // ---------- the panel's width in split view: drag its left edge (or use the arrow keys on it), or fold it to a rail ----------
  // Both are kept in uiPrefs. Phones and chat-only mode have no split, so the CSS ignores both there.
  const mainEl = document.querySelector('main'), grip = $('asideGrip'), hideAsideBtn = $('hideAside'), showAsideBtn = $('showAside');
  const ASIDE_MIN = 320, WORK_MIN = 480, ASIDE_STEP = 24;
  const asideMax = () => Math.max(ASIDE_MIN, Math.min(Math.round(innerWidth * 0.6), innerWidth - WORK_MIN));
  const asideW = () => Math.round(asideEl.getBoundingClientRect().width);
  // the matrix and the graph get the width the panel gives up; the graph refits only once a drag ends
  let relayoutRaf = 0;
  function relayout(fit) {
    cancelAnimationFrame(relayoutRaf);
    relayoutRaf = requestAnimationFrame(() => { mxMore(); if (view === 'graph') { cy.resize(); if (fit) fitView(false); } });
  }
  function syncGrip() {
    grip.setAttribute('aria-valuemin', ASIDE_MIN); grip.setAttribute('aria-valuemax', asideMax());
    grip.setAttribute('aria-valuenow', asideW());
  }
  // null: back to the default width; otherwise clamped so the matrix keeps WORK_MIN
  function setAsideW(w, save) {
    if (w == null) mainEl.style.removeProperty('--aside-w');
    else { w = Math.round(Math.min(asideMax(), Math.max(ASIDE_MIN, w))); mainEl.style.setProperty('--aside-w', w + 'px'); }
    if (save) { if (w == null) delete uiPrefs.asideW; else uiPrefs.asideW = w; saveUi(); }
    syncGrip(); relayout(save);
  }
  function setAsideOff(on, focus) {
    if (on) { closeHist(false, true); closeModels(); }
    document.body.classList.toggle('aside-off', on);
    if (!on && uiPrefs.hist && !isMobile() && !isWide()) openHist(false, true);
    uiPrefs.asideOff = on; saveUi();
    hideAsideBtn.setAttribute('aria-expanded', String(!on)); showAsideBtn.setAttribute('aria-expanded', String(!on));
    hideTip(); relayout(true);
    if (focus) (on ? showAsideBtn : hideAsideBtn).focus({ preventScroll: true });
  }
  hideAsideBtn.addEventListener('click', () => setAsideOff(true, true));
  showAsideBtn.addEventListener('click', () => setAsideOff(false, true));
  $('railChat').addEventListener('click', () => { showTab('chat'); input.focus({ preventScroll: true }); });
  $('railCtx').addEventListener('click', () => { showTab('ctx'); tabCtx.focus({ preventScroll: true }); });
  // drag: the panel grows as the edge moves left; Escape puts the width back
  let drag = null;
  grip.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); grip.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, w: asideW(), saved: uiPrefs.asideW };
    document.body.classList.add('aside-drag'); hideTip();
  });
  grip.addEventListener('pointermove', e => {
    if (!drag || (!drag.moved && Math.abs(e.clientX - drag.x) < 3)) return;
    drag.moved = true; setAsideW(drag.w + drag.x - e.clientX, false);
  });
  const endDrag = cancel => {
    if (!drag) return;
    const d = drag; drag = null;
    document.body.classList.remove('aside-drag');
    if (cancel) setAsideW(d.saved == null ? null : d.saved, false);
    else if (d.moved) setAsideW(asideW(), true);
  };
  grip.addEventListener('pointerup', () => endDrag(false));
  grip.addEventListener('pointercancel', () => endDrag(true));
  grip.addEventListener('dblclick', () => setAsideW(null, true));
  grip.addEventListener('keydown', e => {
    const k = e.key;
    if (k === 'Escape' && drag) { e.preventDefault(); endDrag(true); return; }
    let w = null;
    if (k === 'ArrowLeft') w = asideW() + ASIDE_STEP;
    else if (k === 'ArrowRight') w = asideW() - ASIDE_STEP;
    else if (k === 'Home') w = ASIDE_MIN;
    else if (k === 'End') w = asideMax();
    else if (k === 'Enter') { e.preventDefault(); setAsideOff(true, true); return; }
    else return;
    e.preventDefault(); setAsideW(w, true);
  });
  // a narrower window clamps the saved width without forgetting it
  addEventListener('resize', () => { if (uiPrefs.asideW) setAsideW(uiPrefs.asideW, false); else syncGrip(); });
  if (uiPrefs.asideW) setAsideW(uiPrefs.asideW, false); else syncGrip();
  if (uiPrefs.asideOff) setAsideOff(true);
  // the chat opens first; after that, the layout last chosen in the top bar
  if (!isMobile()) setLayout(['chat', 'matrix', 'graph'].includes(uiPrefs.layout) ? uiPrefs.layout : 'chat', true);

  (window.claude && window.claude.use ? window.claude.use('sample') : Promise.resolve(null)).then(s => {
    sample = s || null;
    setupModels(sample && sample.models);
    document.body.classList.toggle('ai-off', !sample);
    setOff(sample ? '' : 'ช่องพิมพ์ถาม AI ใช้ได้เมื่อเปิดหน้านี้ผ่าน npm start (http://localhost:5273) ปุ่มคำถามตัวอย่างใช้ได้เสมอ');
    setBusy(false); autosize();
    if (sample && sample.limits) sample.limits().then(l => { toolsOK = !!(l && l.tools); }).catch(() => {});
  }).catch(() => setOff('เชื่อมต่อ AI ไม่สำเร็จ ปุ่มคำถามตัวอย่างยังใช้ได้'));

  // ---------- graph interaction ----------
  function stop() { timers.forEach(clearTimeout); timers = []; }
  cy.on('tap', 'node.plan', e => {
    stop();
    const pid = e.target.id();
    const c = state.drills.length ? state.drills[0][1] : null;
    state.question = null; state.focus = null; state.plans = [pid];
    state.drills = c ? [[pid, c]] : [];
    pickedPlan = pid;
    applyGraph(); renderPanel(); showTab('ctx');
  });
  cy.on('tap', 'node.cov', e => { openGrant(state.plans[0], e.target.id().slice(3)); showTab('ctx'); });
  cy.on('tap', 'node.topic', () => { stop(); state.focus = null; renderPanel(); showTab('ctx'); });
  cy.on('tap', 'node.grp', e => {
    stop();
    const k = e.target.data('gkey');
    if (state.open.has(k)) state.open.delete(k); else state.open.add(k);
    state.question = null;
    applyGraph();
  });
  cy.on('tap', 'node.detail', e => {
    stop();
    state.question = null; state.focus = { type: 'detail', id: e.target.id().slice(2) };
    applyGraph(); renderPanel(); showTab('ctx');
  });
  cy.on('tap', 'node.clause', e => {
    stop();
    const from = state.focus && state.focus.type === 'detail' ? state.focus.id : null;
    state.question = null; state.focus = { type: 'clause', id: e.target.id().slice(2), from };
    applyGraph(); renderPanel(); showTab('ctx');
  });
  cy.on('mouseover', 'node', () => { cy.container().style.cursor = 'pointer'; });
  cy.on('mouseout', 'node', () => { cy.container().style.cursor = 'default'; });

  function relabel() {
    cy.nodes('.cov').forEach(n => n.data('label', covLabel(cov(n.id().slice(3)))));
    cy.nodes('.detail').forEach(n => n.data('label', detailLabel(n.id().slice(2))));
    cy.nodes('.clause').forEach(n => n.data('label', clauseLabel(n.id().slice(2))));
    cy.edges().forEach(e => e.data('lab', lab(e.data('th'), e.data('tech'))));
    cy.edges('.part').toggleClass('techlab', state.tech);
    cy.nodes('.qpath').forEach(n => n.data('numlabel', stepMark(n.data('num')) + n.data('label')));
  }
  document.getElementById('traceExit').addEventListener('click', () => {
    stop();
    state.question = null; state.focus = null;
    applyGraph(); renderPanel();
  });

  // app-bar popovers: one open at a time; outside click or Escape closes and returns focus
  const POPS = [['infoBtn', 'infoPop'], ['menuBtn', 'menuPop']].map(([b, p]) => ({ btn: document.getElementById(b), pop: document.getElementById(p) }));
  function closePops(except, refocus) {
    POPS.forEach(x => {
      if (x === except || x.pop.hidden) return;
      x.pop.hidden = true; x.btn.setAttribute('aria-expanded', 'false');
      if (refocus) x.btn.focus();
    });
  }
  POPS.forEach(x => x.btn.addEventListener('click', e => {
    e.stopPropagation();
    closePops(x);
    const open = x.pop.hidden;
    x.pop.hidden = !open; x.btn.setAttribute('aria-expanded', String(open));
  }));
  document.addEventListener('click', e => { if (!e.target.closest('.pop-wrap')) closePops(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePops(null, true); });

  document.getElementById('resetBtn').addEventListener('click', () => {
    closePops();
    stop();
    Object.assign(state, { plans: ['p2p'], drills: [], focus: null, question: null });
    pickedPlan = null;
    go('matrix');
    applyGraph({ force: true }); renderPanel();
  });
  const techToggle = document.getElementById('techToggle');
  function setTech(on) { state.tech = on; techToggle.checked = on; document.body.classList.toggle('techmode', on); relabel(); renderPanel(); }
  techToggle.addEventListener('change', e => { setTech(e.target.checked); uiPrefs.tech = state.tech; saveUi(); });
  if (uiPrefs.tech) setTech(true);
  const sizes = [...document.querySelectorAll('#textSize input')];
  function setText(v) { document.body.dataset.text = v; sizes.forEach(x => { x.checked = x.value === v; }); autosize(); }
  setText(sizes.some(x => x.value === uiPrefs.text) ? uiPrefs.text : 'm');
  document.getElementById('textSize').addEventListener('change', e => { setText(e.target.value); uiPrefs.text = e.target.value; saveUi(); });
  // clearing the history cannot be undone: it asks for a second click, and forgets the first one when the menu closes
  const wipeBtn = document.getElementById('wipeBtn');
  const wipeReset = () => { wipeBtn.classList.remove('confirm'); wipeBtn.querySelector('.mi-l').textContent = 'ล้างประวัติแชททั้งหมด'; };
  document.getElementById('menuBtn').addEventListener('click', () => { wipeReset(); wipeBtn.disabled = !chats.length; });
  wipeBtn.addEventListener('click', () => {
    if (!wipeBtn.classList.contains('confirm')) { wipeBtn.classList.add('confirm'); wipeBtn.querySelector('.mi-l').textContent = 'กดอีกครั้งเพื่อลบ ' + chats.length + ' แชท'; return; }
    chats = []; drafts = {}; storeDrafts(); persist(); newChat(); closePops(null, true); notice('ล้างประวัติแชทแล้ว');
  });
  document.getElementById('zIn').addEventListener('click', () => cy.animate({ zoom: { level: cy.zoom() * 1.25, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } } }, { duration: 200 }));
  document.getElementById('zOut').addEventListener('click', () => cy.animate({ zoom: { level: cy.zoom() / 1.25, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } } }, { duration: 200 }));
  document.getElementById('zFit').addEventListener('click', () => fitTo(cy.nodes(), true, 1.2));
  window.addEventListener('resize', () => { clearTimeout(window.__rt); window.__rt = setTimeout(() => { cy.resize(); fitView(false); }, 80); });

  // #c=<chat id> opens a saved chat, #<question id> a sample question on the graph
  function fromHash() {
    let h = '';
    try { h = decodeURIComponent(location.hash.slice(1)); } catch (e) {}   // "#%"
    if (h.startsWith('c=')) {
      const id = h.slice(2);
      if (cur && cur.id === id) return;
      if (chats.some(c => c.id === id)) { openChat(id); return; }
      if (cur) newChat();
      window.history.replaceState(null, '', location.pathname + location.search);
      notice('ไม่พบแชทจากลิงก์นี้ ประวัติแชทเก็บแยกในแต่ละเบราว์เซอร์');
      return;
    }
    const q = D.questions.find(x => x.id === h);
    if (q) { if (!isMobile()) setLayout('graph', true); runQuestion(q); showTab('ctx'); }
    else if (!h && cur) newChat();
  }
  window.addEventListener('hashchange', fromHash);

  // ---------- start ----------
  (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(() => {
    cy.style().update();
    applyGraph({ force: true }); renderPanel();
    fromHash();
  });
  window.__cy = cy; window.__state = state;
})();
