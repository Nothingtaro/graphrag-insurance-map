// Text from a log, put into a Markdown report. The log holds whatever was typed or posted, so nothing in it may become a
// hidden link, an image, HTML or a heading there, and a line in an unexpected shape is read as far as it goes instead of stopping the report.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
export const text = v => v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');   // String({ toString: 1 }) throws
export const md = v => text(v).replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/[\\`*[\]|]/g, '\\$&').replace(/^([#>+-])/, '\\$1');
export const list = v => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
