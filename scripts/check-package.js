'use strict';
// Check our own build before release. Never extract a user-supplied transfer here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const Zip = require('adm-zip');
const pkg = require('../package.json');
const root = pkg.name + '-' + pkg.version;
assert.equal(pkg.version, require('../extension/package.json').version);
assert.equal(pkg.version, require('../package-lock.json').packages[''].version);
const zip = new Zip('dist/' + root + '.zip');
const vsix = fs.readFileSync('dist/' + root + '.vsix');
assert.deepEqual(zip.readFile(root + '/dist/' + root + '.vsix'), vsix);
const extension = new Zip(vsix);
assert(extension.getEntry('extension/extension.js'));
for (const archive of [zip, extension]) {
  const seen = new Set();
  for (const entry of archive.getEntries()) {
    const name = entry.entryName;
    assert(!seen.has(name));
    seen.add(name);
    assert(!/^(?:\/|[a-z]:)|\\|(^|\/)(?:\.\.|vault|\.local|\.git|\.env[^/]*|CONTINUE\.md|github-publishing\.md)(\/|$)|\.(?:sqlite.*|jsonl|log|db)$/i.test(name));
    if (archive === zip) assert(name.startsWith(root + '/'));
    if (!entry.isDirectory && !/\.(png|vsix)$/.test(name)) {
      assert(!/(?:[A-Z]:[\\/]+Users|\/Users|\/home)[\\/]+[^\s\\/]+/i.test(entry.getData().toString()),
        'Review absolute home path in ' + name);
    }
  }
}
for (const file of ['adm-zip/LICENSE', 'marked/LICENSE.md', 'highlight.js/LICENSE'])
  assert(zip.getEntry(root + '/node_modules/' + file));
async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-package-'));
  let child;
  try {
    zip.extractAllTo(dir);
    child = spawn(process.execPath, ['server/main.js', '--demo'], {
      cwd: path.join(dir, root),
      env: { ...process.env, NO_OPEN: '1', PORT: '0', NODE_PATH: '', TEMP: dir, TMP: dir, TMPDIR: dir },
      stdio: ['ignore', 'pipe', 'inherit'],
      windowsHide: true,
    });
    const [data] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(20000) });
    const origin = String(data).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    const page = await (await fetch(origin)).text();
    const token = page.match(/name="viewer" content="([a-f0-9]+)"/)[1];
    const res = await fetch(origin + '/api/state', { method: 'POST', headers: { 'x-viewer': token } });
    assert.equal((await res.json()).threads.length, 17);
    console.log('Offline demo and VSIX checks passed');
  } finally {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
boot().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
