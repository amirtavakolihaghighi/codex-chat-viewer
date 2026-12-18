'use strict';
// Standalone, local-only backup worker. No HTTP listener, editor process or npm
// installation needed. Only discovered rollouts are read, never fs.watch paths.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { discover, inspect, lines, name, parse } = require('./reader');
const { workspacePath } = require('./paths');
const { atomic, Vault } = require('./vault');

function trigger(record) {
  const d = record?.payload;
  if (!d) return;
  if (record.type === 'compacted') return 'Compaction';
  if (record.type === 'response_item' && d.type === 'message') {
    if (d.role === 'user') return 'Prompt';
    if (d.role === 'assistant' && d.phase !== 'commentary') return 'Answer';
  }
  if (record.type !== 'event_msg') return;
  if (d.type === 'user_message') return 'Prompt';
  if (d.type === 'turn_aborted') return 'Interrupt';
  if (d.type === 'task_complete') return 'Turn complete';
  if (d.type === 'agent_message' && d.phase !== 'commentary') return 'Answer';
  if (d.type !== 'item_completed') return;
  const type = d.item?.type?.replaceAll('_', '').toLowerCase();
  if (type === 'usermessage') return 'Prompt';
  if (type === 'agentmessage' && d.item.phase !== 'commentary') return 'Answer';
}

// Read only appended records. Leave incomplete UTF-8/JSON for the next notification.
function appended(file, start) {
  let reason;
  let offset = start;
  for (const line of lines(file.file, file.size, start)) {
    const next = offset + Buffer.byteLength(line) + 1;
    if (next > file.size) break;
    offset = next;
    try {
      const event = trigger(JSON.parse(line));
      if (event && (event !== 'Turn complete' || !reason)) reason = event;
    } catch {
      /* Damaged lines are still preserved in the raw snapshot. */
    }
  }
  return { reason, offset };
}

class Checkpoints {
  constructor(config) {
    this.config = config;
    this.vault = new Vault(config.vault);
    this.positions = new Map();
    this.pending = new Map();
  }
  scan(reconcile = false) {
    const { home, codeRoot } = this.config;
    const warnings = [],
      errors = [],
      events = new Set();
    const sources = discover(home, warnings, codeRoot);
    let versions;
    const latest = (id) => {
      versions ||= this.vault.list(errors);
      return versions.find((v) => v.id === id);
    };
    let added = 0;
    for (const src of sources) {
      const { id } = src.info;
      try {
        for (const f of src.files) {
          const old = this.positions.get(f.file);
          if (old && old.size === f.size && old.mtimeMs === f.mtimeMs) continue;
          const rewrite = old && f.size <= old.size;
          const update = reconcile && !old ? { offset: f.size } : appended(f, rewrite ? 0 : old?.offset || 0);
          this.positions.set(f.file, { size: f.size, mtimeMs: f.mtimeMs, offset: update.offset });
          if (update.reason || rewrite) this.pending.set(id, update.reason || 'History changed');
        }
        if (!reconcile && !this.pending.has(id)) continue;
        const previous = latest(id);
        const reason = this.pending.get(id) || 'Catch-up';
        if (
          !this.pending.has(id) &&
          previous &&
          !previous.imported &&
          src.files.length === previous.segments.length &&
          src.files.every(
            (f, i) =>
              f.mtimeMs < previous.saved &&
              f.size === previous.segments[i].size &&
              name(f.file) === previous.segments[i].original
          ) &&
          (!src.info.title || src.info.title === previous.title) &&
          src.info.archived === previous.archived
        )
          continue;
        this.pending.set(id, reason);
        const head = src.chain.at(-1);
        if (!head) throw Error('No readable history segment');
        const meta = inspect(head.file);
        src.info.cwd = workspacePath(src.info.cwd || meta.cwd);
        if (!src.info.title) {
          src.info.title = previous?.title;
          if (!src.info.title || src.info.title === 'Untitled conversation') {
            src.info.title = parse({ ...src, info: { ...src.info, title: '' } }).info.title;
          }
        }
        src.info.updated = Math.max(src.info.updated, head.mtimeMs);
        if (this.vault.save(src, previous)) {
          added++;
          events.add(reason);
        }
        this.pending.delete(id);
      } catch (e) {
        this.pending.set(id, this.pending.get(id) || 'Retry');
        errors.push(id + ': ' + e.message);
      }
    }
    const ids = new Set(sources.map((s) => s.info.id));
    for (const id of this.pending.keys()) if (!ids.has(id)) this.pending.delete(id);
    return {
      stamp: Date.now(),
      added,
      reason: [...events].join(', ') || 'Catch-up',
      errors: [...errors, ...warnings].slice(0, 10),
    };
  }
}

function run(dir) {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const config = read('settings.json');
  if (!config.enabled) return;
  // A SQLite writer lock is automatically released even after a crash.
  const lock = new DatabaseSync(path.join(dir, 'instance.sqlite'));
  try {
    lock.exec('BEGIN IMMEDIATE');
  } catch (e) {
    lock.close();
    if (e.errcode === 5) return;
    throw e;
  }
  let engine = new Checkpoints(config);
  const watched = new Map();
  let status = { id: config.id, pid: process.pid, started: Date.now(), log: [] };
  try {
    const prior = read('status.json');
    if (prior.vault === config.vault) status.log = prior.log || [];
  } catch {}
  status.vault = config.vault;
  let timer,
    retry = 500;
  function schedule(ms = 200) {
    if (!timer) timer = setTimeout(() => check(false), ms);
  }
  function check(reconcile) {
    clearTimeout(timer);
    timer = null;
    const problems = [];
    for (const folder of ['sessions', 'archived_sessions']) {
      const root = path.join(config.home, folder);
      if (!fs.existsSync(root)) {
        watched.get(root)?.close();
        watched.delete(root);
        continue;
      }
      if (watched.has(root)) continue;
      try {
        const handle = fs.watch(root, { recursive: true }, (_, file) => {
          if (!file || file.endsWith('.jsonl')) schedule();
        });
        watched.set(root, handle);
        handle.on('error', () => {
          handle.close();
          watched.delete(root);
          schedule(1000);
        });
      } catch (e) {
        problems.push('File notifications: ' + e.message);
      }
    }
    let entry;
    try {
      if (!fs.existsSync(config.home)) throw Error('Codex home unavailable');
      if (!fs.existsSync(config.vault)) throw Error('Backup folder unavailable. Reconnect it to resume.');
      entry = engine.scan(reconcile);
    } catch (e) {
      entry = { stamp: Date.now(), added: 0, errors: [e.message], reason: 'Retry' };
    }
    entry.errors.push(...problems);
    if (engine.pending.size || problems.length || entry.reason === 'Retry') {
      schedule(retry);
      retry = Math.min(retry * 2, 30000);
    } else retry = 500;
    if (reconcile || entry.added || entry.errors.length || status.errors?.length) {
      status.checked = entry.stamp;
      status.errors = entry.errors;
      if (entry.added || entry.errors.length) status.log = [entry, ...status.log].slice(0, 50);
      atomic(path.join(dir, 'status.json'), JSON.stringify(status));
    }
  }
  // Report readiness before a potentially large first backfill.
  atomic(path.join(dir, 'status.json'), JSON.stringify({ ...status, checked: Date.now() }));
  check(true);
  setInterval(() => check(true), 60000);
  // Stop cooperatively. Never terminate an unrelated process by a stale PID.
  setInterval(() => {
    let next;
    try {
      next = read('settings.json');
    } catch (e) {
      if (e.code !== 'ENOENT') return;
    }
    if (next?.enabled && next.id === config.id) {
      if (next.vault !== config.vault) {
        config.vault = next.vault;
        status.vault = next.vault;
        status.log = [];
        engine = new Checkpoints(config);
        check(true);
      }
      return;
    }
    for (const handle of watched.values()) handle.close();
    lock.close();
    process.exit(0);
  }, 1000);
}
if (require.main === module) run(__dirname);
module.exports = { trigger, appended, Checkpoints };
