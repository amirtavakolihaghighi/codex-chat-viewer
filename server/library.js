'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hash, name, discover, parse, walk } = require('./reader');
const { Vault, bundle, readSegment } = require('./vault');
const { render, exportChat, markdown } = require('./render');
const { Worker } = require('node:worker_threads');
const { binary, unarchive } = require('./codex');
const { defaultCodeRoot } = require('./vscode-titles');
const { workspacePath } = require('./paths');
const { Background } = require('./background');
const unique = (arr) => [...new Set(arr)];
const directory = (p) => {
  try {
    return !!p && path.isAbsolute(p) && !/^[\\/]{2}/.test(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const subset = (p, root) => {
  const rel = path.relative(root, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

class Library {
  constructor({ home, data, vault, demo = false, codeRoot = defaultCodeRoot() }) {
    this.codeRoot = demo ? null : codeRoot;
    this.background = new Background(data, home, this.codeRoot, demo);
    this.native = demo ? null : binary();
    this.home = home;
    this.data = data;
    fs.mkdirSync(data, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path.join(data, 'library.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS prefs(k TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY,sig TEXT,info TEXT);
      CREATE TABLE IF NOT EXISTS events(id TEXT,n INTEGER,kind TEXT,body TEXT,meta TEXT,PRIMARY KEY(id,n));
      CREATE TABLE IF NOT EXISTS notes(file TEXT,stamp INTEGER,digest TEXT,body TEXT,PRIMARY KEY(file,stamp));`);
    this.vault = new Vault(this.get('vault', vault || path.join(data, 'vault')));
    this.sources = new Map();
  }
  get(k, fallback) {
    const row = this.db.prepare('select data from prefs where k=?').get(k);
    return row ? JSON.parse(row.data) : fallback;
  }
  set(k, v) {
    this.db.prepare('insert or replace into prefs values(?,?)').run(k, JSON.stringify(v));
  }
  index(id, source) {
    const sig = hash(JSON.stringify([4, source.info, source.chain, source.files]));
    const hit = this.db.prepare('select info from threads where id=? and sig=?').get(id, sig);
    if (hit) return JSON.parse(hit.info);
    const { info, items } = parse(source);
    this.db.exec('begin immediate');
    try {
      this.db.prepare('delete from events where id=?').run(id);
      const put = this.db.prepare('insert into events values(?,?,?,?,?)');
      items.forEach(({ text, kind, ...meta }, n) => put.run(id, n, kind, text, JSON.stringify(meta)));
      this.db.prepare('insert or replace into threads values(?,?,?)').run(id, sig, JSON.stringify(info));
      this.db.exec('commit');
    } catch (e) {
      this.db.exec('rollback');
      throw e;
    }
    return info;
  }
  scan() {
    const warnings = [],
      live = discover(this.home, warnings, this.codeRoot);
    const versions = this.vault.list(warnings);
    const ids = new Set(live.map((s) => s.info.id));
    const all = [...live];
    for (const s of [...versions].sort((a, b) => b.updated - a.updated))
      if (!ids.has(s.id)) {
        all.push(this.vault.source(s));
        ids.add(s.id);
      }
    const sources = new Map();
    for (const src of all) {
      try {
        const id = src.info.id;
        src.info = this.index(id, src);
        sources.set(id, src);
      } catch (e) {
        warnings.push(src.info.id + ': ' + e.message);
      }
    }
    this.sources = sources;
    this.warnings = warnings;
    this.versions = versions;
    for (const { id } of this.db.prepare('select id from threads').all()) {
      if (!sources.has(id)) {
        this.db.prepare('delete from events where id=?').run(id);
        this.db.prepare('delete from threads where id=?').run(id);
      }
    }
    this.memory();
    this.scanned = Date.now();
    return this.state();
  }
  memory() {
    const files = [
      ...walk(path.join(this.home, 'memories'), '.md'),
      ...walk(path.join(this.home, 'memories_v2'), '.md'),
    ];
    const instructions = path.join(this.home, 'AGENTS.md');
    if (fs.existsSync(instructions) && fs.lstatSync(instructions).isFile()) files.push(instructions);
    for (const file of files) {
      try {
        if (fs.statSync(file).size > 5000000) continue;
        const rel = path.relative(this.home, file),
          body = fs.readFileSync(file, 'utf8'),
          digest = hash(body);
        const latest = this.db
          .prepare('select stamp,digest from notes where file=? order by stamp desc limit 1')
          .get(rel);
        if (latest?.digest === digest) continue;
        // The timestamp is also a per-file key. Two scans can share a clock tick.
        const stamp = Math.max(Date.now(), (latest?.stamp ?? -1) + 1);
        this.db.prepare('insert into notes values(?,?,?,?)').run(rel, stamp, digest, body);
      } catch (e) {
        this.warnings.push(e.message);
      }
    }
  }
  state() {
    const background = this.background.status();
    if (background.checked && background.checked !== this.lastCheck) {
      this.versions = this.vault.list();
      this.lastCheck = background.checked;
    }
    const mappings = this.get('mappings', {}),
      threads = [];
    for (const { info } of this.sources.values()) {
      const cwd = workspacePath(mappings[info.id]) || info.cwd;
      const issues = [...info.issues];
      if (cwd && !directory(cwd)) issues.push('Folder unavailable');
      if (info.parent && !this.sources.has(info.parent)) issues.push('Parent unavailable');
      const saved = this.versions.find((s) => s.id === info.id)?.saved;
      threads.push({
        ...info,
        original: info.cwd,
        cwd,
        issues,
        saved,
        personal: this.get('meta:' + info.id, {}),
      });
    }
    threads.sort((a, b) => b.updated - a.updated);
    return {
      threads,
      home: this.home,
      vault: this.vault.dir,
      scanned: this.scanned,
      warnings: this.warnings,
      executable: this.native,
      platform: process.platform,
      versions: this.versions.map(({ id, title, saved, key, imported, segments }) => ({
        id,
        title,
        saved,
        key,
        imported,
        bytes: segments.reduce((n, x) => n + x.size, 0),
      })),
      history: this.get('history', []).map((entry) => ({
        ...entry,
        changes: entry.changes.map((change) => ({
          ...change,
          from: workspacePath(change.from),
          to: workspacePath(change.to),
        })),
      })),
      auto: this.get('auto', false),
      background,
      log: [...this.get('log', []), ...(background.log || [])].sort((a, b) => b.stamp - a.stamp),
      notes: this.db.prepare('select file,stamp from notes order by stamp desc').all(),
    };
  }
  source(id) {
    if (this.sources.has(id)) return this.sources.get(id);
    const s = this.versions.find((v) => v.key === id);
    if (!s) throw Error('Chat not found. Refresh the library.');
    const src = this.vault.source(s);
    src.info = this.index(id, src);
    return src;
  }
  *items(id, full = false, n = null) {
    const sql =
      'select n,kind,meta,' +
      (full ? 'body' : 'substr(body,1,16000)') +
      ' as text,length(cast(body as blob)) as bytes from events where id=?' +
      (n === null ? '' : ' and n=?') +
      ' order by n';
    for (const { meta, ...row } of this.db.prepare(sql).iterate(id, ...(n === null ? [] : [n]))) {
      yield { ...JSON.parse(meta), ...row, more: Buffer.byteLength(row.text) < row.bytes };
    }
  }
  chat(id, n = null) {
    const { info } = this.source(id);
    const items = Array.from(this.items(id, n !== null, n), (i) => {
      const html = render(i);
      return { ...i, text: undefined, html, excerpt: i.text.slice(0, 200) };
    });
    return { info, items };
  }
  export({ id, ids, format, only, safe }) {
    if (ids && format === 'zip' && ids.length) return bundle(unique(ids).map((key) => this.source(key)));
    const src = this.source(id);
    if (format === 'zip') return bundle(src);
    if (format === 'jsonl') {
      if (src.files.length !== 1) throw Error('This chat has multiple segments. Use a ZIP bundle.');
      return readSegment(src.files[0]);
    }
    if (!['html', 'md'].includes(format)) throw Error('Unknown format');
    return exportChat(src.info, this.items(id, true), format, only, safe);
  }
  async search(q) {
    if (!q.text?.trim()) return [];
    // Isolate arbitrary regular expressions so a pathological query can be stopped.
    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'search.js'), {
        workerData: { q, db: path.join(this.data, 'library.sqlite'), ids: [...this.sources.keys()] },
      });
      const timer = setTimeout(() => {
        worker.terminate();
        reject(Error('Search timed out. Narrow your query.'));
      }, 10000);
      worker.once('message', (x) => {
        clearTimeout(timer);
        x.error ? reject(Error(x.error)) : resolve(x);
      });
      worker.once('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
  }
  backup(automatic = false) {
    this.scan();
    let added = 0;
    const errors = [];
    for (const src of this.sources.values())
      if (!src.info.backup) {
        const latest = this.versions.find((v) => v.id === src.info.id);
        if (
          automatic &&
          latest &&
          !latest.imported &&
          src.files.every((f) => f.mtimeMs < latest.saved) &&
          latest.segments.length === src.files.length &&
          latest.segments.every(
            (s, i) => s.size === src.files[i].size && s.original === name(src.files[i].file)
          ) &&
          latest.title === src.info.title &&
          latest.archived === src.info.archived
        )
          continue;
        try {
          if (this.vault.save(src, latest)) added++;
        } catch (e) {
          errors.push(src.info.title + ': ' + e.message);
        }
      }
    this.set('log', [{ stamp: Date.now(), added, errors }, ...this.get('log', [])].slice(0, 100));
    this.versions = this.vault.list(this.warnings);
    return this.state();
  }
  async restoreArchived(id) {
    if (!this.native || this.restoring) throw Error('Native restore unavailable or already running.');
    this.scan();
    const src = this.sources.get(id);
    if (!src || src.info.backup || !src.info.archived || src.files.length !== 1 || !src.files[0].archived)
      throw Error('Only a single native archived rollout can be unarchived.');
    const filename = name(src.files[0].file);
    if (
      !filename.endsWith(id + '.jsonl') ||
      fs.existsSync(
        path.join(
          this.home,
          'sessions',
          filename.slice(8, 12),
          filename.slice(13, 15),
          filename.slice(16, 18),
          filename
        )
      )
    )
      throw Error('Unexpected rollout name or destination already exists.');
    this.restoring = true;
    try {
      this.vault.save(
        src,
        this.versions.find((s) => s.id === id)
      );
      const restored = await unarchive(this.home, id);
      const state = this.scan();
      if (restored !== id || !state.threads.some((x) => x.id === id && !x.archived && !x.backup))
        throw Error('Codex did not confirm an active thread. Refresh to check the result.');
      return state;
    } finally {
      this.restoring = false;
    }
  }
  saveMap(map, history) {
    this.db.exec('begin immediate');
    try {
      this.set('mappings', map);
      this.set('history', history);
      this.db.exec('commit');
    } catch (e) {
      this.db.exec('rollback');
      throw e;
    }
    return this.state();
  }
  handle(action, q = {}) {
    switch (action) {
      case 'state':
        return this.scanned ? this.state() : this.scan();
      case 'refresh':
        return this.scan();
      case 'chat':
        return this.chat(q.id, q.n ?? null);
      case 'search':
        return this.search(q);
      case 'export':
        return this.export(q);
      case 'meta': {
        this.source(q.id);
        const key = 'meta:' + q.id;
        this.set(key, { ...this.get(key, {}), ...q.values });
        return this.state();
      }
      case 'map': {
        const map = this.get('mappings', {}),
          history = this.get('history', []);
        const target = workspacePath(q.target);
        const prefix = workspacePath(q.prefix);
        if (!directory(target)) throw Error('Choose an existing absolute local directory.');
        let ids = q.ids;
        if (q.prefix) {
          if (!path.isAbsolute(prefix)) throw Error('Use an absolute old folder path.');
          ids = this.state()
            .threads.filter((x) => x.cwd && path.isAbsolute(x.cwd) && subset(x.cwd, prefix))
            .map((x) => x.id);
        }
        const changes = unique(ids).map((id) => {
          if (!this.sources.has(id)) throw Error('Missing chat');
          const from = workspacePath(map[id]) || this.source(id).info.cwd;
          const to = path.resolve(target, prefix ? path.relative(prefix, from) : '');
          if (!directory(to)) throw Error('Destination does not exist: ' + to);
          return { id, before: map[id] || null, from, to };
        });
        if (!changes.length) throw Error('No matching conversations. Check the original folder.');
        if (!q.apply) return changes;
        if (q.plan && JSON.stringify(q.plan) !== JSON.stringify(changes))
          throw Error('The plan changed. Preview it again.');
        for (const x of changes) map[x.id] = x.to;
        return this.saveMap(map, [{ stamp: Date.now(), changes }, ...history]);
      }
      case 'undo': {
        const history = this.get('history', []),
          map = this.get('mappings', {});
        for (const x of history.shift()?.changes || []) map[x.id] = x.before;
        return this.saveMap(map, history);
      }
      case 'backup':
        return this.backup();
      case 'unarchive':
        return this.restoreArchived(q.id);
      case 'auto':
        this.set('auto', !!q.enabled);
        return this.state();
      case 'background':
        return this.background.set(!!q.enabled, this.vault.dir).then(() => this.state());
      case 'backgroundStatus':
        return this.background.status();
      case 'verify':
        return this.vault.verify();
      case 'import':
        this.vault.import(Buffer.from(q));
        return this.scan();
      case 'vault': {
        if (
          !path.isAbsolute(q.dir) ||
          subset(q.dir, this.home) ||
          subset(this.home, q.dir) ||
          subset(this.data, q.dir)
        )
          throw Error('Choose a separate absolute vault directory outside Codex.');
        fs.mkdirSync(q.dir, { recursive: true });
        const dest = fs.realpathSync(q.dir);
        if (subset(dest, fs.existsSync(this.home) ? fs.realpathSync(this.home) : this.home))
          throw Error('Vault cannot be inside Codex.');
        if (fs.readdirSync(dest).some((f) => !['objects', 'snapshots'].includes(f)))
          throw Error('Choose an empty directory or a viewer vault.');
        this.background.retarget(dest);
        this.vault = new Vault(dest);
        this.set('vault', dest);
        return this.scan();
      }
      case 'memory': {
        const row = this.db.prepare('select body from notes where file=? and stamp=?').get(q.file, q.stamp);
        return { html: markdown(row.body), text: row.body };
      }
      default:
        throw Error('Unknown action');
    }
  }
}
module.exports = { Library };
