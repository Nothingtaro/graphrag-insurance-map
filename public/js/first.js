// Runs as the first thing in <body>: the page is drawn once in the layout it will end up in, instead of showing the matrix
// and jumping to the chat when app.js has loaded.
(() => {
  let ui = {}; try { ui = JSON.parse(localStorage.getItem('graphrag.ui.v1') || '{}') || {}; } catch { /* storage off or damaged: the defaults */ }
  if (matchMedia('(max-width:899px)').matches) return;
  if (!['matrix', 'graph'].includes(ui.layout)) document.body.classList.add('chat-wide');
  if (ui.rail) document.body.classList.add('hist-rail');
})();
