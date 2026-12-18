'use strict';
// Check Git objects, never the contents of untracked directories. Do not echo matches.
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const git = (...args) => execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 });
const lines = (...args) => git(...args).toString().trimEnd().split('\n').filter(Boolean);
const normalize = (s) => s.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '')
  .replaceAll('ي', 'ی').replaceAll('ك', 'ک');
const blocked = fs.existsSync('.privacy-local')
  ? normalize(fs.readFileSync('.privacy-local', 'utf8')).split(/\r?\n/).map(x => x.trim()).filter(Boolean)
  : [];
const checks = {
  email: /[\w.+-]+@(?!users\.noreply\.github\.com\b|noreply\.github\.com\b)[\w.-]+\.[a-z]{2,}/i,
  address: /\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b|(?:^|[\s[])(?:[a-f0-9]{0,4}:){2,}[a-f0-9:]*[a-f0-9](?=[\s\]]|$)/im,
  home: /(?:[a-z]:[\\/]+users|\/(?:home|Users))[\\/]+[^\\/\s]+/i,
  credential: /(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[a-z0-9_-]{12,}|AKIA[A-Z0-9]{16}|-----BEGIN [\w ]*PRIVATE KEY-----|:\/\/[^/\s:]+:[^/\s]+@/i,
  secret: /(?:password|access_token|api_key|client_secret)\s*[:=]\s*['"]?[a-z0-9_+./=-]{8,}/i,
};
let count = 0;
function fail(where, kind) {
  console.error(where + ': ' + kind);
  process.exitCode = 1;
}
function scan(where, text) {
  for (const [kind, pattern] of Object.entries(checks)) if (pattern.test(text)) fail(where, kind);
  if (blocked.some(value => normalize(text).includes(value))) fail(where, 'local exclusion');
}
function file(name, sha) {
  count++;
  const where = 'object ' + sha.slice(0, 12);
  scan(where, name);
  if (/(^|\/)(vault|\.local|\.codex[^/]*|node_modules|dist|\.env[^/]*|\.privacy-local|CONTINUE\.md|github-publishing\.md)(\/|$)|\.(sqlite.*|db|log|jsonl|zip|vsix|pem|key)$/i.test(name))
    return fail(where, 'private or generated path');
  const bytes = git('cat-file', 'blob', sha);
  if (name.endsWith('.png')) {
    if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return fail(where, 'PNG signature');
    let pos = 8, type;
    while (pos + 12 <= bytes.length && type !== 'IEND') {
      type = bytes.toString('ascii', pos + 4, pos + 8);
      if (!['IHDR', 'IDAT', 'IEND'].includes(type)) fail(where, 'PNG ancillary chunk');
      pos += 12 + bytes.readUInt32BE(pos);
    }
    if (pos !== bytes.length || type !== 'IEND') fail(where, 'PNG structure');
  } else if (bytes.includes(0) || !require('node:buffer').isUtf8(bytes)) fail(where, 'unreviewed binary');
  else scan(where, bytes.toString());
}
const args = process.argv.slice(2);
if (args[0] === '--staged') {
  for (const entry of git('ls-files', '-s', '-z').toString().split('\0').filter(Boolean)) {
    const [, sha, name] = entry.match(/^100(?:644|755) ([0-9a-f]+) 0\t(.+)$/s) || [];
    if (!sha) throw Error('Unsupported index entry');
    file(name, sha);
  }
} else {
  const tips = args.length ? args : ['--all'];
  const seen = new Set();
  for (const line of lines('rev-list', '--objects', ...tips)) {
    const sha = line.split(' ')[0];
    const type = git('cat-file', '-t', sha).toString().trim();
    if (type === 'tag' || type === 'commit') {
      scan(type + ' ' + sha.slice(0, 12), git('cat-file', type, sha).toString());
    }
    if (type !== 'commit') continue;
    // A blob may have been renamed without changing its hash.
    for (const entry of git('ls-tree', '-rz', sha).toString().split('\0').filter(Boolean)) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      const [, id, name] = entry.match(/^100(?:644|755) blob ([0-9a-f]+)\t(.+)$/s) || [];
      if (!id) throw Error('Unsupported tree entry');
      file(name, id);
    }
  }
}
if (!count) throw Error('No files checked');
console.log('Privacy scan: ' + count + ' file versions; ' + (process.exitCode ? 'review required' : 'passed'));
