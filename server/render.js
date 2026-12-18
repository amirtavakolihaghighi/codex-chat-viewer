'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Marked } = require('marked');
const hl = require('highlight.js');
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const renderer = new Marked({
  renderer: {
    html: ({ text }) => esc(text),
    image: ({ text }) => esc(text || 'Image'),
    link({ href, tokens }) {
      const inner = this.parser.parseInline(tokens);
      return /^https?:\/\//i.test(href)
        ? `<a href="${esc(href)}" rel="noopener noreferrer" target="_blank">${inner}</a>`
        : inner;
    },
    code({ lang, text }) {
      lang = (lang || '').split(/\s/)[0];
      const value =
        text.length < 50000 && lang && hl.getLanguage(lang)
          ? hl.highlight(text, { language: lang, ignoreIllegals: true }).value
          : esc(text);
      return `<div class="codebar">${esc(lang || 'text')}<button data-copy>Copy</button></div><pre><code>${value}</code></pre>`;
    },
  },
});
function markdown(s) {
  try {
    return s.length < 200000 ? renderer.parse(s) : '<pre>' + esc(s) + '</pre>';
  } catch {
    return '<pre>' + esc(s) + '</pre>';
  }
}
function render(i) {
  if (i.kind === 'user') return '<div class="plain" dir="auto">' + esc(i.text) + '</div>';
  if (['answer', 'note'].includes(i.kind)) return markdown(i.text);
  if (i.kind === 'edit')
    return (
      '<pre class="diff">' +
      i.text
        .split('\n')
        .map(
          (l) =>
            `<span class="${l.startsWith('+') ? 'plus' : l.startsWith('-') ? 'minus' : ''}">${esc(l)}</span>`
        )
        .join('\n') +
      '</pre>'
    );
  return '<pre>' + esc(i.text) + '</pre>';
}
const labels = {
  user: 'You',
  answer: 'Codex',
  note: 'Progress',
  event: 'Event',
  tool: 'Tool',
  command: 'Command',
  agent: 'Agent',
  edit: 'File change',
  error: 'Error',
};
function redact(s) {
  return s
    .replace(/(?:[A-Z]:[\\/]|\/)(?:Users|home)[\\/][^\\/\s]+/gi, '[home]')
    .replace(/\b(?:sk-[\w-]{10,}|gh[pousr]_[\w-]{10,}|github_pat_[\w-]{10,})/g, '[redacted]')
    .replace(
      /((?:password|api[_-]?key|authorization|access[_-]?token)\s*['"]?\s*[:=]\s*['"]?(?:Bearer )?)[^'"\s,]+/gi,
      '$1[redacted]'
    );
}
function exportChat(info, items, format, only, safe) {
  const html = format === 'html',
    title = safe ? redact(info.title) : info.title;
  const out = [
    html
      ? `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>${esc(title)}</title><style>${fs.readFileSync(path.join(__dirname, '../public/style.css'), 'utf8')}body{display:block;overflow:auto;height:auto}button{display:none}main{max-width:860px;margin:auto;padding:20px}main:has(#short:checked) article:not(.user,.answer){display:none}main:has(#short:checked) article.note{display:none}:root:has(#night:checked){color-scheme:dark;--bg:#15191e;--card:#1d232a;--ink:#e7edf1;--muted:#abb6c0;--line:#333c45;--soft:#28313a;--accent:#79dec0;--code:#151c22}.exportbar{margin:18px 0}@media print{.exportbar{display:none}pre{max-height:none;overflow:visible}}</style><main><h1>${esc(title)}</h1><div class="flex exportbar"><label><input id="night" type="checkbox"> Dark mode</label>${only || safe ? '' : '<label><input id="short" type="checkbox"> Conversation only</label>'}</div>`
      : '# ' + title,
  ];
  for (const x of items) {
    if ((only || safe) && !['user', 'answer'].includes(x.kind)) continue;
    const i = safe ? { ...x, text: redact(x.text), images: [] } : x;
    const heading = labels[i.kind] + (i.label ? ' — ' + i.label : '');
    if (html)
      out.push(
        `<article class="msg ${i.kind}"><strong>${esc(heading)}</strong> <small>${esc(new Date(i.time).toLocaleString())}</small><div class="prose">${render(i)}${(i.images || []).map((src) => '<img src="' + esc(src) + '">').join('')}</div></article>`
      );
    else
      out.push(
        '## ' +
          heading +
          '\n\n' +
          (['user', 'answer', 'note'].includes(i.kind) ? i.text : i.text.replace(/^/gm, '    '))
      );
  }
  return out.join('\n\n') + (html ? '</main>' : '');
}
module.exports = { markdown, render, exportChat };
