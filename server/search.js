'use strict';
const {
  workerData: { q, db, ids },
  parentPort,
} = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
try {
  const conn = new DatabaseSync(db, { readOnly: true }),
    valid = new Set(ids);
  const pattern = q.regex ? q.text : q.text.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    q.word ? '(?<![\\p{L}\\p{N}_])(?:' + pattern + ')(?![\\p{L}\\p{N}_])' : pattern,
    q.sensitive ? 'u' : 'iu'
  );
  const rows = conn.prepare(
    "select id,n,kind,json_extract(meta,'$.label') as label,body from events where (?='' or kind=?) order by id,n"
  );
  const hits = [];
  for (const x of rows.iterate(q.kind || '', q.kind || '')) {
    if (!valid.has(x.id) || (q.id && x.id !== q.id)) continue;
    const body = (x.label || '') + ' ' + x.body,
      m = re.exec(body);
    if (!m) continue;
    hits.push({
      id: x.id,
      n: x.n,
      kind: x.kind,
      before: body.slice(Math.max(0, m.index - 90), m.index),
      hit: m[0].slice(0, 180),
      after: body.slice(m.index + m[0].length, m.index + m[0].length + 120),
    });
    if (hits.length === 400) break;
  }
  conn.close();
  parentPort.postMessage(hits);
} catch (e) {
  parentPort.postMessage({ error: e.message });
}
