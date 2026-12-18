'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const Zip = require('adm-zip');
const { Library } = require('../server/library');
const { hash, lines } = require('../server/reader');
const { markdown } = require('../server/render');
const stamp = '2026-10-10T12:15:00Z';
const record = (type, payload) => JSON.stringify({ timestamp: stamp, type, payload }) + '\n';
const meta = (id, extra = {}) => record('session_meta', { id, cwd: os.tmpdir(), ...extra });
const event = (type, fields) => record('event_msg', { type, ...fields });
const item = (type, fields) => event('item_completed', { item: { type, ...fields } });
const prompt = (text) => item('UserMessage', { content: [{ text }] });
const reply = (text) => item('AgentMessage', { phase: 'final_answer', content: [{ text }] });
const example =
  prompt('Hello world') +
  item('AgentMessage', { phase: 'commentary', content: [{ text: 'Working' }] }) +
  item('CommandExecution', { command: ['echo hello'], aggregated_output: 'success', exit_code: 0 }) +
  reply('Finished');
function setup(t, body = example) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-unit-')),
    home = path.join(root, 'home'),
    data = path.join(root, 'viewer'),
    dir = path.join(home, 'sessions', '2026', '10', '10'),
    id = randomUUID(),
    file = path.join(dir, 'rollout-' + id + '.jsonl');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, meta(id) + body);
  const lib = new Library({ home, data, demo: true });
  t.after(() => {
    lib.db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, lib, id, file, home, data, dir };
}
test('Agent Host titles map by backing thread ID and update on refresh without losing viewer overrides', (t) => {
  const { root, lib, id } = setup(t);
  lib.codeRoot = root;
  const host = randomUUID();
  const storage = path.join(root, 'User/globalStorage');
  const folder = path.join(root, 'agentSessionData', host);
  fs.mkdirSync(storage, { recursive: true });
  fs.mkdirSync(folder, { recursive: true });
  const session = new DatabaseSync(path.join(folder, 'session.db'));
  session.exec('CREATE TABLE session_metadata(key TEXT, value TEXT)');
  session.prepare("INSERT INTO session_metadata VALUES ('codex.threadId', ?)").run(id);
  session.close();
  const db = new DatabaseSync(path.join(storage, 'agent-host.db'));
  try {
    db.exec(`CREATE TABLE sessions_v2(session_uri, provider, payload, modified_time);
      CREATE TABLE chats_v2(owner_session_uri, storage_resource, chat_order, provider_data, metadata, tombstoned);`);
    const uri = 'codex:/' + host;
    db.prepare("INSERT INTO sessions_v2 VALUES (?, 'codex', '{}', 100)").run(uri);
    const summary = (title) => JSON.stringify({ data: { summary: title } });
    const insert = db.prepare('INSERT INTO chats_v2 VALUES (?, ?, 0, ?, ?, ?)');
    insert.run(uri, uri, JSON.stringify({ sessionId: host }), summary('Old deleted name'), 1);
    insert.run(uri, uri, JSON.stringify({ sessionId: host }), summary('Review project'), 0);
    assert.equal(lib.scan().threads[0].title, 'Review project');
    lib.handle('meta', { id, values: { title: 'Private label' } });
    db.prepare('UPDATE chats_v2 SET metadata=? WHERE tombstoned=0').run(summary('New title'));
    const thread = lib.scan().threads[0];
    assert.equal(thread.title, 'New title');
    assert.equal(thread.personal.title, 'Private label');
    assert.match(lib.export({ id, format: 'md' }), /^# New title/);
    assert.equal(lib.chat(id).items[0].excerpt, 'Hello world');
    db.exec('DROP TABLE chats_v2');
    assert.equal(lib.scan().threads[0].title, 'Hello world');
  } finally {
    db.close();
  }
});
test('only Windows drive-absolute namespaces are unwrapped', () => {
  const { workspacePath } = require('../server/paths');
  assert.equal(workspacePath('\\\\?\\c:\\Work\\سلام'), 'c:\\Work\\سلام');
  for (const p of [
    'C:\\Work',
    '/tmp/project',
    '\\\\server\\share',
    '\\\\?\\UNC\\server\\share',
    '\\\\.\\C:',
    '\\\\?\\C:relative',
  ])
    assert.equal(workspacePath(p), p);
});
test(
  'extended Windows folders resolve in the viewer without rewriting transcripts',
  { skip: process.platform !== 'win32' },
  (t) => {
    const { lib, root, id, file } = setup(t);
    const extended = path.toNamespacedPath(root);
    const contents =
      meta(id, { cwd: extended }) +
      example +
      item('FileChange', { changes: { [extended + '\\app.js']: { type: 'add', content: 'hello' } } });
    fs.writeFileSync(file, contents);
    const thread = lib.scan().threads[0];
    assert.equal(thread.cwd, root);
    assert.equal(thread.original, root);
    assert.deepEqual(thread.issues, []);
    assert.deepEqual(thread.changes, [path.join(root, 'app.js')]);
    assert.equal(lib.handle('map', { prefix: extended, target: extended })[0].to, root);
    assert.equal(lib.export({ id, format: 'jsonl' }).toString(), contents);
    fs.writeFileSync(file, meta(id, { cwd: extended + '\\absent' }) + example);
    assert(lib.scan().threads[0].issues.includes('Folder unavailable'));
  }
);
test('byte boundaries preserve UTF-8 across chunks', (t) => {
  const { file } = setup(t);
  const s = 'a'.repeat(262143) + 'سلام';
  fs.writeFileSync(file, s + '\nnext\n');
  assert.deepEqual([...lines(file, Buffer.byteLength(s) + 1)], [s]);
});
test('does not duplicate response items and structured messages', (t) => {
  const { lib, id } = setup(
    t,
    example + record('response_item', { type: 'message', role: 'assistant', content: [{ text: 'Finished' }] })
  );
  const x = lib.scan().threads[0];
  assert.equal(x.questions, 1);
  assert.equal(x.answers, 1);
  assert.deepEqual(
    lib.chat(id).items.map((x) => x.kind),
    ['user', 'note', 'command', 'answer']
  );
});
test('inherited chain honors byte cutoff, not file count', (t) => {
  const { lib, id, file, dir } = setup(t, prompt('سلام'));
  const end = fs.statSync(file).size;
  fs.appendFileSync(file, reply('discarded'));
  const next = path.join(dir, 'rollout-' + id + '_' + randomUUID() + '.jsonl');
  fs.writeFileSync(next, meta(id, { history_base: { thread_id: id, end_byte_offset: end } }) + reply('kept'));
  fs.utimesSync(next, new Date(), new Date(Date.now() + 2000));
  const s = lib.scan();
  assert.equal(s.threads.length, 1);
  assert.equal(s.threads[0].segments, 2);
  assert.deepEqual(
    lib.chat(id).items.map((x) => x.excerpt),
    ['سلام', 'kept']
  );
  assert.throws(() => lib.export({ id, format: 'jsonl' }), /multiple/);
  const zip = lib.export({ id, format: 'zip' });
  fs.unlinkSync(file);
  fs.unlinkSync(next);
  lib.handle('import', zip);
  assert.deepEqual(
    lib.chat(id).items.map((x) => x.excerpt),
    ['سلام', 'kept']
  );
});
test('missing history base reported', (t) => {
  const { lib, file, id } = setup(t);
  fs.writeFileSync(
    file,
    meta(id, { history_base: { thread_id: randomUUID(), end_byte_offset: 1 } }) + example
  );
  assert.match(lib.scan().threads[0].issues[0], /Missing/);
});
test('cycle cannot cause an endless history walk', (t) => {
  const { lib, file, id } = setup(t);
  fs.writeFileSync(file, meta(id, { history_base: { thread_id: id, end_byte_offset: 1 } }) + example);
  assert.match(lib.scan().threads[0].issues[0], /Invalid/);
});
test('legacy messages and tool call output pair correctly', (t) => {
  const { lib, id } = setup(
    t,
    record('response_item', { type: 'message', role: 'user', content: [{ text: 'hello' }] }) +
      record('response_item', {
        type: 'function_call',
        name: 'exec_command',
        call_id: 'abc',
        arguments: '{"cmd":"echo hi"}',
      }) +
      record('response_item', { type: 'function_call_output', call_id: 'abc', output: 'hello output' }) +
      event('agent_message', { message: 'Done' })
  );
  lib.scan();
  const turns = lib.chat(id).items;
  assert.equal(turns.length, 3);
  assert.match(turns[1].html, /hello output/);
});
test('damaged lines, interrupts and unavailable folders are reported', (t) => {
  const { lib, file, id } = setup(t);
  fs.writeFileSync(
    file,
    meta(id, { cwd: file + '-missing' }) +
      'oops\n' +
      prompt('ok') +
      event('turn_aborted', { reason: 'stopped' })
  );
  const x = lib.scan().threads[0];
  assert.equal(x.interrupts, 1);
  assert.equal(x.issues.length, 2);
  assert.equal(x.questions, 1);
});
test('SQLite title takes precedence, unseen threads reported', (t) => {
  const { lib, id, home } = setup(t);
  const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
  db.exec('create table threads(id text,title text,name text)');
  db.prepare('insert into threads values(?,?,?)').run(id, 'Other', 'Chosen');
  db.prepare('insert into threads values(?,?,?)').run(randomUUID(), 'Other', null);
  db.close();
  const s = lib.scan();
  assert.equal(s.threads[0].title, 'Chosen');
  assert.equal(s.warnings.length, 1);
});
test('per-response usage is not added to cumulative totals', (t) => {
  const usage = record('token_usage_record', {
    response_id: 'r1',
    usage: { total_tokens: 99, input_tokens: 90, cached_input_tokens: 31, output_tokens: 9 },
  });
  const { lib } = setup(
    t,
    example + usage + usage + event('token_count', { info: { total_token_usage: { total_tokens: 100 } } })
  );
  const x = lib.scan().threads[0];
  assert.equal(x.tokens, 99);
  assert.equal(x.cached, 31);
});
test('structured changes retain patch and status', (t) => {
  const { lib, id } = setup(
    t,
    example +
      item('FileChange', {
        changes: { 'file.ts': { type: 'update', unified_diff: '-hello\n+world' } },
        status: 'completed',
      })
  );
  assert.deepEqual(lib.scan().threads[0].changes, ['file.ts']);
  assert.match(lib.chat(id).items.at(-1).html, /class="plus"/);
});
test('search respects literal, regex, case and whole word modes', async (t) => {
  const { lib } = setup(t, example + prompt('a+b سلام'));
  lib.scan();
  for (const [q, n] of [
    [{ text: 'a+b' }, 1],
    [{ text: 'سلا', word: true }, 0],
    [{ text: 'hELLo', sensitive: true }, 0],
    [{ text: 'he..o', regex: true, kind: 'user' }, 1],
    [{ text: 'success', kind: 'command' }, 1],
  ])
    assert.equal((await lib.search(q)).length, n);
  await assert.rejects(lib.search({ text: '[', regex: true }));
});
test('reassignment previews, applies and undoes without touching source', (t) => {
  const { lib, id, file, root } = setup(t),
    before = hash(fs.readFileSync(file));
  lib.scan();
  const q = { ids: [id], target: root };
  assert.equal(lib.handle('map', q)[0].to, root);
  assert.equal(lib.state().history.length, 0);
  assert.equal(lib.handle('map', { ...q, apply: true }).threads[0].cwd, root);
  assert.equal(lib.handle('undo').threads[0].cwd, os.tmpdir());
  assert.equal(hash(fs.readFileSync(file)), before);
  assert.throws(() => lib.handle('map', { ids: [id], target: 'relative' }));
});
test('archive and restore reader retain historical versions and searchable deleted chat', async (t) => {
  const { lib, file, id } = setup(t);
  const a = lib.backup();
  assert.equal(lib.backup().versions.length, 1);
  fs.appendFileSync(file, reply('New content'));
  const b = lib.backup();
  assert.equal(b.versions.length, 2);
  fs.unlinkSync(file);
  assert(lib.scan().threads[0].backup);
  assert.equal((await lib.search({ text: 'New content' })).length, 1);
  assert.equal(lib.chat(a.versions[0].key).items.at(-1).excerpt, 'Finished');
  assert.equal(lib.chat(id).items.at(-1).excerpt, 'New content');
  assert.equal(lib.vault.verify().errors.length, 0);
});
test('vault verification detects damaged object', (t) => {
  const { lib } = setup(t);
  lib.backup();
  fs.writeFileSync(lib.vault.object(lib.versions[0].segments[0].chunks[0]), 'corrupt');
  assert.equal(lib.vault.verify().errors.length, 1);
});
test('import does not overwrite existing live chat', (t) => {
  const { lib, file, id } = setup(t);
  lib.scan();
  const z = lib.export({ id, format: 'zip' });
  fs.appendFileSync(file, reply('live update'));
  const before = hash(fs.readFileSync(file));
  lib.handle('import', z);
  assert.equal(hash(fs.readFileSync(file)), before);
  assert.equal(lib.chat(id).items.at(-1).excerpt, 'live update');
});
test('ZIP tampering refused and no path traversal', (t) => {
  const { lib, id, root } = setup(t);
  lib.scan();
  const zip = new Zip(lib.export({ id, format: 'zip' }));
  zip.updateFile('0.jsonl', Buffer.from('bad'));
  zip.addFile('../outside', Buffer.from('test'));
  assert.throws(() => lib.handle('import', zip.toBuffer()), /Invalid segment/);
  assert(!fs.existsSync(path.join(root, 'outside')));
});
test('vault cannot be the Codex home or a child', (t) => {
  const { lib, home } = setup(t);
  assert.throws(() => lib.handle('vault', { dir: path.join(home, 'vault') }));
});
test('same-millisecond edits retain both memory versions without collecting unrelated files', (t) => {
  const { lib, home } = setup(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  fs.writeFileSync(path.join(home, 'auth.json'), 'private');
  const file = path.join(home, 'AGENTS.md');
  fs.writeFileSync(file, 'original');
  lib.scan();
  fs.writeFileSync(file, 'revised');
  const s = lib.backup();
  assert.equal(s.notes.length, 2);
  assert.equal(lib.handle('memory', s.notes[0]).text, 'revised');
  assert.equal(lib.scan().notes.length, 2);
  assert.equal(lib.handle('memory', s.notes[1]).text, 'original');
  assert.equal(lib.versions[0].segments.length, 1);
});
test('safe export suppresses tools, path, images and common secrets', (t) => {
  const sample = ['C:', 'Users', 'private', 'dir'].join('\\') + ' sk-' + 'abcdefghijklmnop';
  const { lib, id, file } = setup(t, example + reply(sample));
  lib.scan();
  const html = lib.export({ id, format: 'html', safe: true });
  assert(!/sk-abc|private\\dir|echo hello/.test(html));
  assert.match(html, /redacted/);
  assert.deepEqual(lib.export({ id, format: 'jsonl' }), fs.readFileSync(file));
});
test('rendering does not load external Markdown images or execute raw HTML', () => {
  const html = markdown(
    '<script>alert(1)</script>\n\n![tracking](https://example.com/image)\n\n[bad](javascript:alert(1))'
  );
  assert(!/<script|<img|href="javascript:/.test(html));
});
test('large content has a bounded preview and full retrieval', (t) => {
  const { lib, id } = setup(t, prompt('🌱'.repeat(20000)));
  lib.scan();
  assert(lib.chat(id).items[0].more);
  assert(!lib.chat(id, 0).items[0].more);
});
test('native restore is unavailable in demo mode', async (t) => {
  const { lib, id } = setup(t);
  await assert.rejects(lib.restoreArchived(id), /unavailable/);
});
