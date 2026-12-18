'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { hash, name, inspect, uuid } = require('./reader');

function atomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, data, { mode: 0o600, flush: true });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function readSegment(part) {
  const paths = Array.isArray(part.file) ? part.file : [part.file];
  const buffers = paths.map((file, i) => {
    const data = fs.readFileSync(file);
    if (part.chunks && hash(data) !== part.chunks[i]) throw Error('Damaged vault segment');
    return data;
  });
  return buffers.length === 1 ? buffers[0] : Buffer.concat(buffers);
}
function bundle(source) {
  const Zip = require('adm-zip');
  const zip = new Zip();
  const sources = Array.isArray(source) ? source : [source];
  const files = sources.flatMap((x) => x.files);
  if (files.length > 511 || files.reduce((sum, f) => sum + f.size, 0) > 512 * 1024 * 1024)
    throw Error('Choose a smaller selection (511 segments or 512 MiB maximum).');
  const manifests = sources.map((source, n) => {
    const prefix = sources.length === 1 ? '' : n + '/';
    const segments = source.files.map((part, index) => {
      const data = readSegment(part);
      if (data.length !== part.size) throw Error('Chat changed during export. Refresh and retry.');
      const filename = prefix + index + '.jsonl';
      zip.addFile(filename, data);
      return {
        filename,
        original: part.original || name(part.file),
        hash: hash(data),
        end: source.chain.find((x) => x.file === part.file)?.end,
      };
    });
    const { id, title, updated, archived, cwd } = source.info;
    const order = source.chain.map((x) => source.files.findIndex((f) => f.file === x.file));
    return { version: 1, id, title, updated, archived, cwd, segments, order };
  });
  const json = JSON.stringify(manifests.length === 1 ? manifests[0] : { version: 2, threads: manifests });
  if (Buffer.byteLength(json) > 1024 * 1024) throw Error('Manifest too large. Export fewer chats.');
  zip.addFile('manifest.json', Buffer.from(json));
  const result = zip.toBuffer();
  if (result.length > 256 * 1024 * 1024) throw Error('Bundle too large for import. Export fewer chats.');
  return result;
}

class Vault {
  constructor(dir) {
    this.dir = dir;
  }
  object(key) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid object identifier');
    return path.join(this.dir, 'objects', key);
  }
  put(data) {
    const key = hash(data),
      dest = this.object(key);
    if (!fs.existsSync(dest)) atomic(dest, data);
    else if (hash(fs.readFileSync(dest)) !== key) throw Error('Damaged vault object: ' + key);
    return key;
  }
  // Fixed-size immutable objects share unchanged prefixes across versions.
  storeChunks(bytes) {
    const chunks = [],
      step = 1024 * 1024;
    for (let i = 0; i < bytes.length; i += step) chunks.push(this.put(bytes.subarray(i, i + step)));
    return chunks;
  }
  list(warnings = []) {
    const root = path.join(this.dir, 'snapshots');
    if (!fs.existsSync(root)) return [];
    const snapshots = [];
    for (const f of fs.readdirSync(root).filter((x) => /^[a-f0-9]{64}\.json$/.test(x))) {
      try {
        const data = fs.readFileSync(path.join(root, f));
        if (hash(data) !== f.slice(0, -5)) throw Error('Manifest checksum mismatch');
        const row = JSON.parse(data);
        if (
          !uuid.test(row.id) ||
          typeof row.title !== 'string' ||
          !Array.isArray(row.segments) ||
          !Array.isArray(row.order) ||
          !row.order.length ||
          row.order.some((i) => !Number.isInteger(i) || !row.segments[i])
        )
          throw Error('Invalid snapshot');
        for (const x of row.segments) for (const key of x.chunks || [x.hash]) this.object(key);
        snapshots.push({ ...row, key: f.slice(0, -5) });
      } catch (e) {
        warnings.push('Vault: ' + e.message);
      }
    }
    return snapshots.sort((a, b) => b.saved - a.saved);
  }
  source(s) {
    const files = s.segments.map((x) => ({ ...x, file: (x.chunks || [x.hash]).map((k) => this.object(k)) }));
    return {
      info: {
        id: s.id,
        title: s.title,
        cwd: s.cwd,
        updated: s.updated,
        archived: s.archived,
        backup: true,
        issues: [],
        snapshot: s.key,
      },
      files,
      chain: s.order.map((i) => files[i]),
    };
  }
  save(source, latest, imported = false) {
    const { info, files, chain } = source;
    const segments = files.map((part) => {
      const data = readSegment(part);
      if (data.length !== part.size || (!imported && fs.statSync(part.file).mtimeMs !== part.mtimeMs))
        throw Error('Changed during backup; retry after the current turn');
      const chunks = part.chunks || this.storeChunks(data);
      return {
        original: part.original || name(part.file),
        size: data.length,
        chunks,
        end: chain.find((x) => x.file === part.file)?.end,
      };
    });
    const order = chain.map((x) => files.findIndex((f) => f.file === x.file));
    const { id, title, cwd, updated, archived } = info;
    const signature = hash(JSON.stringify({ id, title, cwd, archived, segments, order }));
    if (latest?.signature === signature) return false;
    const data = JSON.stringify({
      id,
      title,
      cwd,
      updated,
      archived,
      segments,
      order,
      signature,
      saved: Date.now(),
      imported,
    });
    atomic(path.join(this.dir, 'snapshots', hash(data) + '.json'), data);
    return true;
  }
  import(data) {
    const Zip = require('adm-zip');
    // Accept only this viewer's bundles. Never extract user-controlled filenames.
    const zip = new Zip(data),
      entries = zip.getEntries();
    if (
      entries.length > 512 ||
      entries.some((x) => x.header.size <= 0) ||
      entries.reduce((n, x) => n + x.header.size, 0) > 512 * 1024 * 1024 ||
      zip.getEntry('manifest.json')?.header.size > 1024 * 1024
    )
      throw Error('Bundle too large or invalid');
    const manifest = JSON.parse(zip.readAsText('manifest.json'));
    const list = manifest.version === 2 ? manifest.threads : [manifest];
    if (!Array.isArray(list) || !list.length || list.length >= entries.length)
      throw Error('Invalid manifest');
    const sources = list.map((m, n) => {
      const prefix = manifest.version === 2 ? n + '/' : '';
      if (
        m.version !== 1 ||
        !uuid.test(m.id) ||
        !Array.isArray(m.order) ||
        !m.order.length ||
        !Array.isArray(m.segments)
      )
        throw Error('Invalid bundle');
      const files = m.segments.map((x, i) => {
        const bytes = zip.readFile(prefix + i + '.jsonl');
        if (
          !bytes ||
          hash(bytes) !== x.hash ||
          !Number.isSafeInteger(x.end ?? 0) ||
          (x.end ?? 0) < 0 ||
          x.end > bytes.length
        )
          throw Error('Invalid segment');
        const chunks = this.storeChunks(bytes),
          file = chunks.map((k) => this.object(k));
        if (inspect(file).id !== m.id) throw Error('Thread ID mismatch');
        return { file, chunks, original: name(x.original), size: bytes.length, end: x.end };
      });
      if (
        new Set(m.order).size !== m.order.length ||
        m.order.some((i) => !Number.isInteger(i) || !files[i]?.end)
      )
        throw Error('Invalid segment order');
      const info = {
        id: m.id,
        title: String(m.title || '').slice(0, 200),
        cwd: String(m.cwd || ''),
        updated: Number(m.updated) || Date.now(),
        archived: !!m.archived,
      };
      return { info, files, chain: m.order.map((i) => files[i]) };
    });
    const previous = this.list();
    for (const src of sources)
      this.save(
        src,
        previous.find((s) => s.id === src.info.id),
        true
      );
  }
  verify() {
    const errors = [],
      snaps = this.list(errors),
      checked = new Set();
    for (const s of snaps)
      for (const x of s.segments)
        for (const key of x.chunks || [x.hash]) {
          if (checked.has(key)) continue;
          try {
            if (hash(fs.readFileSync(this.object(key))) !== key) throw Error('Checksum mismatch');
            checked.add(key);
          } catch (e) {
            errors.push(s.title + ': ' + e.message);
          }
        }
    return { errors, count: checked.size };
  }
}
module.exports = { atomic, bundle, Vault, readSegment };
