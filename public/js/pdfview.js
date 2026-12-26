// The original PDF page behind a clause: an attachment row under the clause, and the reader it opens.
// PDF.js (public/vendor/pdfjs) is loaded the first time a page is needed. Where a clause sits on its page comes from
// places.js, made by ingest/places.py: PL.docs[doc] = { url, w, h, n, printed }, PL.clauses[id] = { b: [[page, x0, y0, x1, y1]], r: table rows }
//   row(k)            the attachment under clause k, as markup; thumbs(root) then draws its small pictures
//   openAt(k, opts)   opens the reader on clause k; opts: host, ids (clauses to switch between), nums (figures in the answer),
//                     opener (gets the focus back), back (show the back button), modal (covers a phone), shown(k), closed()
//   show(k), close()  turn the open reader to another clause, close it
// eslint-disable-next-line no-unused-vars
function makePdfView(D, PL, { esc, icons, label, partsOf }) {
  // ---------- PDF.js ----------
  let lib = null;
  const files = new Map();
  const load = () => lib = lib || import('../vendor/pdfjs/pdf.min.mjs')
    .then(m => { m.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.mjs'; return m; })
    .catch(e => { lib = null; throw e; });   // a failed load is tried again the next time
  function fileFor(doc) {
    if (!files.has(doc)) files.set(doc, load().then(m => m.getDocument({ url: 'doc/' + PL.docs[doc].url }).promise).catch(e => { files.delete(doc); throw e; }));
    return files.get(doc);
  }
  async function draw(canvas, doc, n, width) {
    const page = await (await fileFor(doc)).getPage(n);
    const viewport = page.getViewport({ scale: width * Math.min(2.5, devicePixelRatio || 1) / page.getViewport({ scale: 1 }).width });
    // drawn aside first, so a page being redrawn for another size does not go blank
    const c = document.createElement('canvas');
    c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
    await page.render({ canvas: c, viewport }).promise;
    canvas.width = c.width; canvas.height = c.height;
    canvas.getContext('2d').drawImage(c, 0, 0);
  }

  // ---------- where a clause is ----------
  const placeOf = k => PL.clauses[k];
  const firstPage = k => placeOf(k) ? placeOf(k).b[0][0] : +(/\d+/.exec(D.clauses[k].page) || [1])[0];
  const boxesOn = (k, n) => placeOf(k) ? placeOf(k).b.filter(b => b[0] === n) : [];
  const fileName = doc => PL.docs[doc].url.split('/').pop();
  const printedNo = (doc, n) => { const p = PL.docs[doc].printed[n]; return p && p !== n ? p : 0; };
  function mark(cls, [, x0, y0, x1, y1], d) {
    return `<i class="${cls}" style="left:${100 * x0 / d.w}%;top:${100 * y0 / d.h}%;width:${100 * (x1 - x0) / d.w}%;height:${100 * (y1 - y0) / d.h}%"></i>`;
  }

  // ---------- the attachment under a clause ----------
  function row(k) {
    const doc = D.clauses[k].doc, d = PL.docs[doc], n = firstPage(k), no = printedNo(doc, n);
    const about = placeOf(k) ? `จาก ${d.n} หน้า${no ? ` · เลขบนกระดาษ ${no}` : ''}` : 'ยังระบุตำแหน่งบนหน้าไม่ได้';
    return `<button type="button" class="pdf-row" data-pdf="${k}">`
      + `<span class="pdf-th" style="aspect-ratio:${d.w}/${d.h}"><canvas aria-hidden="true" data-th="${doc}|${n}"></canvas>${boxesOn(k, n).map(b => mark('', b, d)).join('')}</span>`
      + `<span class="pdf-m"><b>ต้นฉบับ PDF หน้า ${n}</b><span class="pdf-f">${esc(fileName(doc))}</span><span>${about}</span></span>`
      + `<span class="pdf-go">เปิดหน้านี้${icons.right}</span></button>`;
  }
  function thumbs(root) {
    root.querySelectorAll('canvas[data-th]').forEach(c => {
      if (c.dataset.on) return;
      c.dataset.on = 1;
      const [doc, n] = c.dataset.th.split('|');
      draw(c, doc, +n, 52).then(() => c.parentNode.classList.add('ok')).catch(() => { delete c.dataset.on; });
    });
  }

  // ---------- the reader ----------
  const el = document.createElement('section');
  el.className = 'pdfv'; el.hidden = true; el.setAttribute('aria-label', 'ต้นฉบับ PDF');
  const button = (act, name, icon, more = '') => `<button type="button" class="icon-btn" data-v="${act}" aria-label="${name}"${more}>${icon}</button>`;
  el.innerHTML = `<div class="pv-bar">
      <button type="button" class="icon-btn pv-back" data-v="back" aria-label="กลับไปแหล่งที่มา" data-tip="กลับ">${icons.left}</button>
      <div class="pv-t"><b role="heading" aria-level="2"></b><span class="pv-f"></span></div>
      <div class="pv-pg" role="group" aria-label="เลื่อนหน้า">${button('prev', 'หน้าก่อน', icons.up)}<span class="pv-n"><b></b> / <span></span></span>${button('next', 'หน้าถัดไป', icons.down)}</div>
      <div class="pv-z" role="group" aria-label="ขนาดหน้า">${button('out', 'ย่อ', icons.minus)}<button type="button" class="pv-fit" data-v="fit" aria-label="พอดีความกว้าง" data-tip="พอดีความกว้าง">100%</button>${button('in', 'ขยาย', icons.plus)}</div>
      <a class="icon-btn" target="_blank" rel="noopener" aria-label="เปิดไฟล์ PDF ในแท็บใหม่" data-tip="เปิดไฟล์ในแท็บใหม่">${icons.ext}</a>
      ${button('close', 'ปิดต้นฉบับ', icons.x, ' data-tip="ปิด (Esc)"')}
    </div>
    <div class="pv-ev"><span class="pv-evl"></span><div class="pv-chips"></div></div>
    <p class="pv-note" hidden></p>
    <div class="pv-stage" tabindex="0" role="region" aria-label="หน้าเอกสาร"></div>
    <p class="sr" role="status"></p>`;
  const $ = s => el.querySelector(s), stage = $('.pv-stage');
  const NARROW = 460;   // a stage narrower than this is a phone
  let cur = null, zoom = 1, page = 1, seen = null, from = null, onClosed = null, onShown = null, covered = [], inHistory = false;

  const say = t => { $('[role=status]').textContent = t; };
  const theMark = () => stage.querySelector('.pv-hl.on') || stage.querySelector('.pv-hl:not(.soft)');
  const sheetOf = n => stage.querySelector(`[data-n="${n}"]`);
  const topIn = x => x.getBoundingClientRect().top - stage.getBoundingClientRect().top;
  // the row of a table whose last figure the answer used
  const isUsed = r => !!r[5] && cur.nums.some(x => new RegExp('(?<![\\d,.])' + x + '$').test(r[5]));

  function sheet(n, width) {
    const { k, doc } = cur, d = PL.docs[doc], no = printedNo(doc, n);
    const others = partsOf(k).filter(x => x !== k).flatMap(x => boxesOn(x, n)).map(b => mark('pv-hl soft', b, d));
    const own = boxesOn(k, n).map(b => mark('pv-hl', b, d));
    const used = placeOf(k) ? (placeOf(k).r || []).filter(r => r[0] === n && isUsed(r)).map(r => mark('pv-hl on', r, d)) : [];
    return `<figure class="pv-page" data-n="${n}" style="width:${width}px"><div class="pv-sheet" style="aspect-ratio:${d.w}/${d.h}">`
      + `<canvas role="img" aria-label="ภาพหน้า ${n}"></canvas><div class="pv-wait"><div><span>กำลังเปิดหน้า ${n}</span></div></div>`
      + [...others, ...own, ...used].join('') + '</div>'
      + `<figcaption>${esc(fileName(doc))} · หน้า ${n}${no ? ` (เลขบนกระดาษ ${no})` : ''}</figcaption></figure>`;
  }
  // every page gets its place at once, and is drawn when it comes near the screen
  function layout() {
    const d = PL.docs[cur.doc], room = stage.clientWidth - (stage.clientWidth < NARROW ? 24 : 56);
    const width = Math.round(Math.min(room, d.w < 400 ? 540 : 860) * zoom);
    if (seen) seen.disconnect();
    stage.innerHTML = Array.from({ length: d.n }, (_, i) => sheet(i + 1, width)).join('');
    seen = new IntersectionObserver(list => list.forEach(e => { if (e.isIntersecting && !e.target.querySelector('canvas').dataset.on) paint(e.target, width); }),
      { root: stage, rootMargin: '400px 0px' });
    stage.querySelectorAll('.pv-page').forEach(f => seen.observe(f));
  }
  // the outlines stay hidden until the page is there (.ok): a box on blank paper points at nothing
  function paint(fig, width) {
    const canvas = fig.querySelector('canvas'), box = fig.querySelector('.pv-sheet'), n = +fig.dataset.n, doc = cur.doc;
    canvas.dataset.on = 1;
    draw(canvas, doc, n, width).then(() => box.classList.add('ok')).catch(() => {
      delete canvas.dataset.on;
      if (!box.isConnected) return;
      box.querySelector('.pv-wait > div').innerHTML = `<b>เปิดหน้านี้ไม่ได้</b><span>${esc(fileName(doc))}</span><button type="button" class="btn" data-v="retry">ลองอีกครั้ง</button>`;
      if (n === page) say('เปิดหน้านี้ไม่ได้');
    });
  }

  function setPage(n) {
    page = n;
    $('.pv-n b').textContent = n;
    $('[data-v=prev]').disabled = n <= 1; $('[data-v=next]').disabled = n >= PL.docs[cur.doc].n;
  }
  function setZoom(z) {
    zoom = Math.max(.6, Math.min(2.4, z));
    $('.pv-fit').textContent = Math.round(zoom * 100) + '%';
    $('[data-v=out]').disabled = zoom <= .61; $('[data-v=in]').disabled = zoom >= 2.39;
  }
  // an A4 page on a phone: as wide as the clause, not as wide as the paper
  function clauseZoom() {
    const p = placeOf(cur.k), d = PL.docs[cur.doc];
    if (stage.clientWidth >= NARROW || d.w < 400 || !p) return 1;
    return Math.max(1, Math.min(2.2, d.w / (p.b[0][3] - p.b[0][1] + 24)));
  }
  function toMark() {
    const m = theMark(), t = m || sheetOf(firstPage(cur.k));
    const above = !m ? 16 : m.classList.contains('on') ? stage.clientHeight * .5 : 48;
    stage.scrollTop += topIn(t) - above;
    if (m && stage.scrollWidth > stage.clientWidth + 4) stage.scrollLeft += m.getBoundingClientRect().left - stage.getBoundingClientRect().left - 12;
  }
  function changeZoom(z) {
    // the marked line stays where it is while it is in view, otherwise the middle of the screen does
    const m = theMark(), y = m ? topIn(m) : 0, inView = m && y < stage.clientHeight && y + m.offsetHeight > 0;
    const midY = (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight, midX = (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth;
    setZoom(z); layout();
    if (inView) stage.scrollTop += topIn(theMark()) - y; else stage.scrollTop = midY * stage.scrollHeight - stage.clientHeight / 2;
    stage.scrollLeft = midX * stage.scrollWidth - stage.clientWidth / 2;
  }

  function show(k) {
    const doc = D.clauses[k].doc, about = D.docs[doc], n = firstPage(k);
    cur = { ...cur, k, doc };
    $('.pv-t b').textContent = about.title;
    $('.pv-f').textContent = 'ไฟล์ ' + fileName(doc);
    $('.pv-t').title = [about.title, 'ไฟล์ ' + fileName(doc), about.issuer, about.effective && 'มีผล ' + about.effective].filter(Boolean).join('\n');
    $('.pv-n > span').textContent = PL.docs[doc].n;
    $('a').href = 'doc/' + PL.docs[doc].url + '#page=' + n;
    el.querySelectorAll('.pv-chip').forEach(x => x.setAttribute('aria-current', String(x.dataset.k === k)));
    $('.pv-note').hidden = !!placeOf(k);
    $('.pv-note').textContent = 'ยังระบุตำแหน่งบนหน้าไม่ได้ ข้อนี้อยู่ในหน้า ' + D.clauses[k].page;
    setZoom(clauseZoom()); layout(); setPage(n); toMark();
    say('หน้า ' + n + ' จาก ' + PL.docs[doc].n);
    if (onShown) onShown(k);
  }
  function openAt(k, { host, ids = [], nums = [], opener = null, back = false, modal = false, shown = null, closed = null } = {}) {
    if (!el.hidden) close({ keepFocus: true });
    const cited = ids.length > 0;
    if (!ids.includes(k)) ids = [k, ...ids.filter(x => !partsOf(k).includes(x))];
    from = opener; onClosed = closed; onShown = shown; cur = { nums };
    host.append(el); el.hidden = false;
    $('.pv-back').hidden = !back;
    $('.pv-evl').textContent = cited ? 'อ้างในคำตอบ' : 'ข้อที่เปิด';
    $('.pv-chips').innerHTML = ids.map(x => `<button type="button" class="pv-chip" data-k="${x}">${esc(label(x, ids))}<span>น.${firstPage(x)}</span></button>`).join('');
    show(k);
    // once more when the panel has its width
    requestAnimationFrame(() => { if (el.hidden) return; setZoom(clauseZoom()); layout(); toMark(); });
    // what the reader covers is out of reach until it closes
    covered = [...host.children].filter(x => x !== el && !x.inert && !/^(SCRIPT|STYLE)$/.test(x.tagName) && !x.matches('.tip,[role=status]'));
    covered.forEach(x => { x.inert = true; });
    if (modal) {   // Back on a phone closes the reader, it does not leave the site
      el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
      history.pushState({ pdf: 1 }, ''); inHistory = true;
    } else { el.removeAttribute('role'); el.removeAttribute('aria-modal'); }
    stage.focus({ preventScroll: true });
  }
  function close({ keepFocus = false, byBack = false } = {}) {
    if (el.hidden) return;
    el.hidden = true;
    covered.forEach(x => { x.inert = false; }); covered = [];
    if (inHistory) { inHistory = false; if (!byBack) history.back(); }
    if (seen) seen.disconnect();
    stage.innerHTML = '';
    if (onClosed) onClosed();
    if (!keepFocus && from && from.isConnected) from.focus({ preventScroll: true });
  }

  function jump(n) {
    stage.scrollTop += topIn(sheetOf(Math.max(1, Math.min(PL.docs[cur.doc].n, n)))) - 16;
  }
  const ACT = {
    back: () => close(), close: () => close(), prev: () => jump(page - 1), next: () => jump(page + 1),
    in: () => changeZoom(zoom * 1.2), out: () => changeZoom(zoom / 1.2), fit: () => changeZoom(1),
    retry: b => {
      const f = b.closest('.pv-page');
      f.querySelector('.pv-wait > div').innerHTML = `<span>กำลังเปิดหน้า ${f.dataset.n}</span>`;
      paint(f, f.clientWidth);
    }
  };
  el.addEventListener('click', e => {
    const chip = e.target.closest('.pv-chip'), b = e.target.closest('[data-v]');
    if (chip) show(chip.dataset.k); else if (b) ACT[b.dataset.v](b);
  });
  stage.addEventListener('scroll', () => {
    const line = stage.getBoundingClientRect().top + stage.clientHeight * .4;
    const f = [...stage.children].find(x => x.getBoundingClientRect().bottom > line);
    if (f) setPage(+f.dataset.n);
  }, { passive: true });
  addEventListener('popstate', () => { if (inHistory) close({ byBack: true }); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || el.hidden || document.querySelector('.hmenu:not([hidden]),.popover:not([hidden]),dialog[open]')) return;
    e.preventDefault(); e.stopPropagation(); close();
  }, true);
  let width = 0;
  new ResizeObserver(() => {
    if (el.hidden || !cur || Math.abs(stage.clientWidth - width) <= 8) return;
    width = stage.clientWidth; layout(); toMark();
  }).observe(stage);

  return { row, thumbs, openAt, show, close, get open() { return !el.hidden; } };
}
