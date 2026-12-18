'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { randomUUID } = require('node:crypto');
const { Library } = require('../server/library');
const { matches } = require('../extension/matches');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

function world(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-transfer-'));
  const home = path.join(root, 'home'),
    data = path.join(root, 'data');
  const lib = new Library({ home, data, demo: true });
  const people = path.join(root, 'old'),
    dest = path.join(root, 'new');
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
  function write(project) {
    const id = randomUUID(),
      file = path.join(home, 'sessions', 'rollout-' + id + '.jsonl');
    const header = JSON.stringify({ type: 'session_meta', payload: { id, cwd: path.join(people, project) } });
    fs.writeFileSync(
      file,
      header +
        '\n' +
        JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: project } }) +
        '\n'
    );
    return { id, file };
  }
  const a = write('سلام'),
    b = write('app');
  fs.mkdirSync(path.join(dest, 'سلام'), { recursive: true });
  fs.mkdirSync(path.join(dest, 'app'));
  t.after(() => {
    lib.db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  lib.scan();
  return { lib, people, dest, a, b };
}
test('bulk mapping respects boundaries, preserves descendants, detects stale previews', (t) => {
  const { lib, people, dest } = world(t);
  const opts = { prefix: people, target: dest },
    plan = lib.handle('map', opts);
  assert.equal(plan.length, 2);
  assert.throws(() => lib.handle('map', { ...opts, prefix: people.slice(0, -1) }));
  assert.throws(() => lib.handle('map', { ...opts, apply: true, plan: [] }));
  const s = lib.handle('map', { ...opts, apply: true, plan });
  assert.deepEqual(
    s.threads.map((x) => x.cwd).sort(),
    [path.join(dest, 'app'), path.join(dest, 'سلام')].sort()
  );
  assert(lib.handle('undo').threads.every((x) => x.cwd.startsWith(people)));
});
test('VS Code detects a missing project with matching folder name', (t) => {
  const { lib, dest } = world(t);
  const { here, candidates } = matches(lib.state().threads, path.join(dest, 'app'));
  assert.equal(here.length, 0);
  assert.equal(candidates.length, 1);
});
test('ZIP transfer keeps each thread and original bytes separate', (t) => {
  const { lib, a, b } = world(t);
  const originals = [a, b].map((x) => fs.readFileSync(x.file));
  const zip = lib.export({ ids: [a.id, b.id], format: 'zip' });
  fs.unlinkSync(a.file);
  fs.unlinkSync(b.file);
  const s = lib.handle('import', zip);
  assert.equal(s.threads.length, 2);
  assert(s.threads.every((x) => x.backup));
  for (const [i, x] of [a, b].entries())
    assert.deepEqual(lib.export({ id: x.id, format: 'jsonl' }), originals[i]);
});
test('large snapshots share immutable chunks and reconstruct exact bytes', (t) => {
  const { lib, a } = world(t);
  fs.appendFileSync(
    a.file,
    JSON.stringify({
      type: 'event_msg',
      payload: { type: 'user_message', message: 'سلام '.repeat(130000) },
    }) + '\n'
  );
  lib.backup();
  const old = lib.versions.find((x) => x.id === a.id);
  fs.appendFileSync(a.file, '{}\n');
  lib.backup();
  const next = lib.versions.find((x) => x.id === a.id),
    bytes = fs.readFileSync(a.file);
  assert.notEqual(old.key, next.key);
  assert.equal(old.segments[0].chunks[0], next.segments[0].chunks[0]);
  fs.unlinkSync(a.file);
  lib.scan();
  assert.equal(lib.chat(a.id).info.questions, 2);
  assert.deepEqual(lib.export({ id: a.id, format: 'jsonl' }), bytes);
});
test('HTTP API refuses other origins and requests without the per-process token', async (t) => {
  const child = spawn(process.execPath, ['server/main.js', '--demo'], {
    env: { ...process.env, PORT: '0', NO_OPEN: '1' },
  });
  t.after(() => child.kill());
  const origin = String((await once(child.stdout, 'data'))[0]).match(/http:\S+/)[0];
  const page = await fetch(origin);
  const token = (await page.text()).match(/name="viewer" content="([^"]+)/)[1];
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const send = (headers) => fetch(origin + '/api/state', { method: 'POST', headers });
  assert.equal((await send({})).status, 403);
  assert.equal((await send({ 'x-viewer': token, origin: 'https://example.com' })).status, 403);
  assert.equal((await send({ 'x-viewer': token })).status, 200);
});
