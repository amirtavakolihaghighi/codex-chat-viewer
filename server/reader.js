'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { displayTitles } = require('./vscode-titles');
const { workspacePath } = require('./paths');

const hash = (data) => createHash('sha256').update(data).digest('hex');
const name = (s) =>
  String(s || '')
    .split(/[\\/]/)
    .pop();
const clean = (s) =>
  String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function* walk(root, ext) {
  if (!fs.existsSync(root) || fs.lstatSync(root).isSymbolicLink()) return;
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, e.name);
    if (e.isDirectory()) yield* walk(file, ext);
    else if (e.isFile() && e.name.endsWith(ext)) yield file;
  }
}

// A history_base boundary is in bytes, not JS characters. Keep one partial
// record between reads; never load the whole rollout just to parse a line.
function* lines(file, end = Infinity, startOffset = 0) {
  let parts = [];
  for (const piece of Array.isArray(file) ? file : [file]) {
    const fd = fs.openSync(piece, 'r');
    let pos = startOffset;
    startOffset = 0;
    try {
      while (pos < end) {
        const buf = Buffer.allocUnsafe(Math.min(256 * 1024, end - pos));
        const n = fs.readSync(fd, buf, 0, buf.length, pos);
        if (!n) break;
        pos += n;
        let start = 0;
        for (;;) {
          const nl = buf.subarray(0, n).indexOf(10, start);
          if (nl < 0) break;
          const tail = buf.subarray(start, nl);
          yield parts.length ? Buffer.concat([...parts, tail]).toString() : tail.toString();
          parts = [];
          start = nl + 1;
        }
        if (start < n) parts.push(buf.subarray(start, n));
      }
    } finally {
      fs.closeSync(fd);
    }
    end -= pos;
    if (end <= 0) break;
  }
  if (parts.length) yield Buffer.concat(parts).toString();
}

function inspect(file) {
  let tries = 0;
  for (const l of lines(file)) {
    if (++tries > 20) break;
    try {
      const r = JSON.parse(l.replace(/^\uFEFF/, ''));
      if (r.type === 'session_meta' && uuid.test(r.payload.id)) return r.payload;
    } catch {}
  }
  throw Error('Missing session metadata');
}

function discover(home, warnings, codeRoot) {
  const rows = new Map(),
    titles = new Map(),
    groups = new Map();
  const states = fs.existsSync(home)
    ? fs
        .readdirSync(home)
        .filter((x) => /^state_\d+\.sqlite$/.test(x))
        .sort((a, b) => parseInt(b.slice(6)) - parseInt(a.slice(6)))
    : [];
  if (states.length) {
    let db;
    try {
      db = new DatabaseSync(path.join(home, states[0]), { readOnly: true });
      const cols = new Set(
        db
          .prepare('pragma table_info(threads)')
          .all()
          .map((r) => r.name)
      );
      const fields = 'id name title cwd archived rollout_path model git_branch updated_at updated_at_ms'
        .split(' ')
        .filter((x) => cols.has(x));
      for (const row of db.prepare('select ' + fields.join(',') + ' from threads').iterate())
        rows.set(row.id, row);
    } catch (e) {
      warnings.push('Codex index unavailable: ' + e.message);
    } finally {
      db?.close();
    }
  }
  const index = path.join(home, 'session_index.jsonl');
  if (fs.existsSync(index))
    for (const l of lines(index)) {
      try {
        const x = JSON.parse(l);
        titles.set(x.id, x.thread_name);
      } catch {}
    }
  for (const root of ['sessions', 'archived_sessions']) {
    for (const file of walk(path.join(home, root), '.jsonl')) {
      try {
        const m = inspect(file),
          { size, mtimeMs } = fs.statSync(file);
        if (!groups.has(m.id)) groups.set(m.id, []);
        groups
          .get(m.id)
          .push({ file, base: m.history_base, archived: root === 'archived_sessions', size, mtimeMs });
      } catch (e) {
        warnings.push(name(file) + ': ' + e.message);
      }
    }
  }
  const vscode = displayTitles(codeRoot, groups);
  const result = [];
  for (const [id, files] of groups) {
    const row = rows.get(id);
    const info = {
      id,
      title: vscode.get(id) || clean(row?.name || titles.get(id) || row?.title).slice(0, 200),
      cwd: row?.cwd,
      model: row?.model,
      branch: row?.git_branch,
      issues: [],
    };
    if (!row && states.length && rows.size) info.issues.push('Not in Codex index');
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    let head = files.find((f) => name(f.file) === name(row?.rollout_path));
    if (!head && row?.rollout_path) info.issues.push('Indexed segment missing');
    head ||= files[0];
    info.archived = !!row?.archived || head.archived;
    info.updated = row?.updated_at_ms || row?.updated_at * 1000 || head.mtimeMs;
    const chain = [],
      visited = new Set();
    let end = head.size;
    while (head) {
      if (visited.has(head) || !Number.isSafeInteger(end) || end < 0 || end > head.size) {
        info.issues.push('Invalid history boundary');
        break;
      }
      visited.add(head);
      chain.unshift({ ...head, end });
      if (!head.base) break;
      const base = head.base;
      head = files.find((f) => name(f.file).endsWith(base.thread_id + '.jsonl'));
      if (!head) {
        info.issues.push('Missing inherited history');
        break;
      }
      end = base.end_byte_offset;
    }
    if (files.length > chain.length) info.issues.push('Additional history segments');
    result.push({ info, chain, files });
  }
  for (const id of rows.keys())
    if (!groups.has(id)) warnings.push('Indexed thread has no readable transcript: ' + id);
  return result;
}

function stringify(x) {
  return typeof x === 'string' ? x : JSON.stringify(x, null, 2) || '';
}
function content(x) {
  return Array.isArray(x) ? x.map((b) => b.text || b.input_text || '').join('\n') : String(x || '');
}
function compact(s) {
  // Some clients wrap a whole screenshot in JSON inside tool output.
  return String(s || '').replace(/[A-Za-z0-9+/=]{8192,}/g, '[binary data omitted]');
}

function parse(src) {
  const info = { ...src.info, issues: [...src.info.issues] },
    items = [],
    legacy = [],
    calls = new Map(),
    seen = new Set(),
    usage = new Set();
  let time,
    bad = 0,
    structured = false,
    finalText = '',
    lastUsage,
    hasTokens = false;
  Object.assign(info, {
    input: 0,
    output: 0,
    cached: 0,
    reasoning: 0,
    tokens: 0,
    duration: 0,
    interrupts: 0,
    changes: [],
    segments: src.chain.length,
    bytes: src.files.reduce((n, f) => n + f.size, 0),
  });
  const add = (kind, text, label = '', extra = {}) =>
    items.push({ kind, text: compact(text), label: String(label), time, ...extra });
  function tokens(u) {
    if (!u) return;
    for (const [k, f] of Object.entries({
      input: 'input_tokens',
      output: 'output_tokens',
      cached: 'cached_input_tokens',
      reasoning: 'reasoning_output_tokens',
      tokens: 'total_tokens',
    }))
      info[k] += Number(u[f]) || 0;
  }
  function changes(ch, status) {
    for (const [rawFile, x] of Object.entries(ch || {})) {
      const file = workspacePath(rawFile);
      const failed = /failed|declined/i.test(status);
      add('edit', x.unified_diff || x.content || x.diff || '', file, { status, action: x.type || 'update' });
      if (!failed && !info.changes.includes(file)) info.changes.push(file);
    }
  }
  function images(blocks) {
    if (!Array.isArray(blocks)) return [];
    return blocks
      .map(
        (b) =>
          b.image_url?.url ||
          b.image_url ||
          b.url ||
          (b.data ? 'data:' + b.mime_type + ';base64,' + b.data : '')
      )
      .filter(
        (s) => typeof s === 'string' && /^data:image\/(?:jpeg|png|gif|webp);base64,[a-zA-Z0-9+/=]+$/.test(s)
      );
  }
  function completed(i) {
    if (i.id && seen.has(i.id)) return;
    if (i.id) seen.add(i.id);
    const t = i.type?.replaceAll('_', '').toLowerCase();
    const status = i.status || '';
    switch (t) {
      case 'usermessage':
        add('user', content(i.content), '', { images: images(i.content) });
        break;
      case 'agentmessage':
        add(i.phase === 'final_answer' ? 'answer' : 'note', content(i.content || i.text));
        break;
      case 'reasoning':
        info.thinking = (info.thinking || 0) + 1;
        break;
      case 'filechange':
        changes(i.changes, status);
        break;
      case 'commandexecution': {
        const cmd = Array.isArray(i.command) ? i.command.at(-1) : i.command;
        add(
          'command',
          stringify(i.command) + '\n\n' + (i.aggregated_output || ''),
          clean(cmd).slice(0, 140),
          { status, exit: i.exit_code }
        );
        break;
      }
      case 'subagentactivity':
        add('agent', i.agent_path || '', i.kind, { target: i.agent_thread_id });
        break;
      case 'websearch':
        add('tool', stringify(i.results), i.query || 'Web search');
        break;
      case 'imageview':
        add('tool', i.path, 'Viewed image');
        break;
      case 'dynamictoolcall':
      case 'mcptoolcall':
        add(
          'tool',
          stringify(i.arguments) + '\n\n' + (content(i.content_items) || stringify(i.result)),
          i.tool || 'Tool',
          { status, images: images(i.content_items) }
        );
        break;
      default:
        if (t) add('tool', stringify(i), i.type, { status });
    }
  }
  for (const segment of src.chain) {
    let first = true;
    for (const line of lines(segment.file, segment.end)) {
      if (!line.trim()) continue;
      let r;
      try {
        r = JSON.parse(line.replace(/^\uFEFF/, ''));
      } catch {
        bad++;
        continue;
      }
      if (!r?.payload) continue;
      const d = r.payload,
        t = d.type;
      time = Date.parse(r.timestamp) || info.updated;
      info.started ||= time;
      if (r.type === 'session_meta' && first) {
        first = false;
        info.cwd ||= d.cwd;
        info.client = d.originator || 'Codex';
        info.version = d.cli_version;
        info.parent =
          d.parent_thread_id || d.source?.subagent?.thread_spawn?.parent_thread_id || d.forked_from_id;
        info.agent = d.agent_nickname || d.source?.subagent?.thread_spawn?.agent_nickname;
        info.isAgent = !!(d.parent_thread_id || d.source?.subagent);
        info.branch ||= d.git?.branch;
      } else if (r.type === 'turn_context') {
        info.model = d.model || info.model;
        info.effort = d.effort || info.effort;
        info.cwd ||= d.cwd;
      } else if (r.type === 'token_usage_record' && (!d.thread_id || d.thread_id === info.id)) {
        if (d.response_id && usage.has(d.response_id)) continue;
        usage.add(d.response_id);
        tokens(d.usage);
        hasTokens = true;
      } else if (r.type === 'compacted') add('event', d.message || '', 'Context compacted');
      else if (r.type === 'event_msg') {
        if (t === 'item_completed' && d.item) {
          if (/^(user|agent)_?message$/i.test(d.item.type)) structured = true;
          completed(d.item);
        } else if (t === 'task_complete') {
          info.duration += Number(d.duration_ms) || 0;
          finalText = d.last_agent_message || '';
          const last = items.at(-1);
          if (finalText && last?.kind === 'note' && last.text === finalText) last.kind = 'answer';
          if (d.error) add('error', stringify(d.error), 'Task failed');
        } else if (t === 'turn_aborted') {
          info.interrupts++;
          add('event', d.reason, 'Interrupted');
        } else if (t === 'error' || t === 'stream_error') add('error', d.message || stringify(d), 'Error');
        else if (t === 'token_count') lastUsage = d.info?.total_token_usage || lastUsage;
        else if (t === 'context_compacted') add('event', '', 'Context compacted');
        else if (t === 'user_message' || t === 'agent_message')
          legacy.push({
            kind: t === 'user_message' ? 'user' : d.phase === 'commentary' ? 'note' : 'answer',
            text: compact(d.message),
            time,
            event: true,
          });
        else if (t === 'patch_apply_end') changes(d.changes, d.success === false ? 'failed' : 'completed');
      } else if (r.type === 'response_item') {
        if (t === 'message' && ['user', 'assistant'].includes(d.role)) {
          const text = content(d.content);
          if (
            d.role === 'user' &&
            /^<(environment_context|permissions instructions|user_instructions|turn_aborted|subagent_notification|collaboration_mode|INSTRUCTIONS|skills_instructions)>/i.test(
              text.trim()
            )
          )
            continue;
          legacy.push({
            kind: d.role === 'user' ? 'user' : d.phase === 'commentary' ? 'note' : 'answer',
            text: compact(text),
            images: images(d.content),
            time,
          });
        } else if (t === 'function_call' || t === 'custom_tool_call') {
          let arg = d.arguments || d.input || '';
          try {
            const x = JSON.parse(arg);
            arg = x.cmd || x.command || arg;
          } catch {}
          const x = {
            kind: /exec_command|shell/.test(d.name) ? 'command' : 'tool',
            text: compact(stringify(arg)),
            label: d.name,
            time,
          };
          calls.set(d.call_id, x);
          legacy.push(x);
        } else if (t === 'function_call_output' || t === 'custom_tool_call_output') {
          const x = calls.get(d.call_id);
          if (x) {
            x.text += '\n\n' + compact(content(d.output));
            x.images = images(d.output);
          }
        }
      }
    }
  }
  info.cwd = workspacePath(info.cwd);
  if (!hasTokens) tokens(lastUsage);
  if (!structured) {
    const roles = new Set(legacy.filter((x) => x.event).map((x) => x.kind === 'user'));
    for (const x of legacy) if (x.event || x.label || !roles.has(x.kind === 'user')) items.push(x);
    items.sort((a, b) => a.time - b.time);
  }
  if (bad) info.issues.push(bad + ' damaged record(s)');
  info.questions = items.filter((x) => x.kind === 'user').length;
  info.answers = items.filter((x) => x.kind === 'answer').length;
  info.steps = items.filter((x) => ['command', 'tool', 'edit', 'agent'].includes(x.kind)).length;
  info.errors = items.filter((x) => x.kind === 'error' || x.status === 'failed').length;
  info.title ||=
    info.agent || clean(items.find((x) => x.kind === 'user')?.text).slice(0, 100) || 'Untitled conversation';
  info.preview = clean(
    items.findLast((x) => x.kind === 'answer')?.text || items.find((x) => x.kind === 'user')?.text
  ).slice(0, 210);
  return { info, items };
}
module.exports = { hash, name, uuid, walk, lines, inspect, discover, parse };
