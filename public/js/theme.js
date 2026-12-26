// Runs before the first paint, so a dark page never flashes white. The choice is one of auto, light, dark.
(() => {
  const KEY = 'graphrag.theme', mq = matchMedia('(prefers-color-scheme: dark)'), ok = v => ['light', 'dark'].includes(v) ? v : 'auto';
  let now = 'auto'; try { now = ok(localStorage.getItem(KEY)); } catch { /* storage is off: the choice lasts until the page closes */ }
  const apply = () => { const dark = now === 'dark' || (now === 'auto' && mq.matches); document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#171E2B' : '#FFFFFF'; dispatchEvent(new Event('themechange')); };
  mq.addEventListener('change', apply); apply();
  addEventListener('storage', e => { if (e.key === KEY || e.key === null) { now = ok(e.newValue); apply(); } });   // changed in another tab
  window.THEME = { get: () => now, set: v => { now = ok(v); try { now === 'auto' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, now); } catch { /* as above */ } apply(); }, dark: () => document.documentElement.dataset.theme === 'dark' };
})();
