'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Checkpoints, trigger } = require('../server/watch-backups');
const { Vault, readSegment, atomic } = require('../server/vault');

const row = (type, payload) => JSON.stringify({ type, payload }) + '\n';
const item = (type, text, phase) =>
  row('event_msg', { type: 'item_completed', item: { type, phase, content: [{ text }] } });
const prompt = (text) => item('UserMessage', text);
const answer = (text) => item('AgentMessage', text, 'final_answer');
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv background '));
  const home = path.join(root, 'home'),
    vault = path.join(root, 'vault'),
    dir = path.join(home, 'sessions', '2026', '12', '17');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(vault);
  const id = randomUUID(),
    file = path.join(dir, 'rollout-' + id + '.jsonl');
  fs.writeFileSync(file, row('session_meta', { id, cwd: root }) + prompt('Initial prompt'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return { root, config: { id: randomUUID(), home, vault, enabled: true }, file, dir, v: new Vault(vault) };
}
test('prompt, final answer, interrupt and legacy message events are recognized', () => {
  assert.equal(trigger(JSON.parse(prompt('a'))), 'Prompt');
  assert.equal(trigger(JSON.parse(answer('b'))), 'Answer');
  assert.equal(trigger(JSON.parse(item('AgentMessage', 'note', 'commentary'))), undefined);
  assert.equal(trigger({ type: 'event_msg', payload: { type: 'turn_aborted' } }), 'Interrupt');
  assert.equal(trigger({ type: 'event_msg', payload: { type: 'task_complete' } }), 'Turn complete');
  assert.equal(trigger({ type: 'response_item', payload: { type: 'message', role: 'assistant' } }), 'Answer');
  assert.equal(trigger({ type: 'event_msg', payload: { type: 'user_message' } }), 'Prompt');
  assert.equal(trigger({ type: 'event_msg', payload: { type: 'agent_message' } }), 'Answer');
});
test('incremental checkpoints preserve complete original bytes and skip unrelated tool changes', (t) => {
  const { config, file, v } = setup(t);
  const worker = new Checkpoints(config);
  assert.equal(worker.scan(true).added, 1);
  fs.appendFileSync(file, item('CommandExecution', 'tool'));
  assert.equal(worker.scan().added, 0);
  const next = Buffer.from(answer('سلام'));
  fs.appendFileSync(file, next.subarray(0, next.length - 8));
  assert.equal(worker.scan().added, 0);
  fs.appendFileSync(file, next.subarray(next.length - 8));
  assert.equal(worker.scan().reason, 'Answer');
  assert.equal(worker.scan().added, 0);
  fs.appendFileSync(file, prompt('Continue'));
  assert.equal(worker.scan().reason, 'Prompt');
  assert.equal(worker.scan(true).added, 0);
  const entries = v.list();
  assert.equal(entries.length, 3);
  const latest = entries.find((x) => x.segments[0].size === fs.statSync(file).size);
  assert.deepEqual(readSegment(v.source(latest).files[0]), fs.readFileSync(file));
  assert.equal(latest.title, 'Initial prompt');
  assert.deepEqual(v.verify().errors, []);
});
test('a failed save stays pending and retries without another write', (t) => {
  const { config, file } = setup(t);
  const worker = new Checkpoints(config);
  worker.scan(true);
  fs.appendFileSync(file, answer('Reply'));
  const save = worker.vault.save;
  worker.vault.save = () => {
    throw Error('offline');
  };
  assert.equal(worker.scan().errors.length, 1);
  worker.vault.save = save;
  assert.equal(worker.scan().added, 1);
  assert.equal(worker.pending.size, 0);
});
async function until(check) {
  for (let tries = 0; tries < 100; tries++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  assert.fail('Timed out waiting for background worker');
}
test('standalone helper saves prompts and answers without HTTP server, switches vault and stops', async (t) => {
  const { root, config, file, v, dir } = setup(t);
  const settings = path.join(root, 'settings.json');
  for (const f of ['reader', 'vault', 'vscode-titles', 'paths', 'watch-backups'])
    fs.copyFileSync(path.join(__dirname, '../server/' + f + '.js'), path.join(root, f + '.js'));
  atomic(settings, JSON.stringify(config));
  const child = spawn(process.execPath, [path.join(root, 'watch-backups.js')], {
    cwd: root,
    windowsHide: true,
    stdio: 'inherit',
  });
  try {
    await until(() => v.list().length === 1);
    fs.appendFileSync(file, answer('First answer'));
    await until(() => v.list().length === 2);
    fs.appendFileSync(file, prompt('Another prompt'));
    await until(() => v.list().length === 3);
    const newFile = path.join(dir, 'new.jsonl');
    fs.writeFileSync(newFile, row('session_meta', { id: randomUUID(), cwd: root }) + prompt('new'));
    await until(() => v.list().length === 4);
    const second = path.join(root, 'second');
    fs.mkdirSync(second);
    atomic(settings, JSON.stringify({ ...config, vault: second }));
    await until(() => new Vault(second).list().length === 2);
    fs.appendFileSync(file, answer('new vault'));
    await until(() => new Vault(second).list().length === 3);
    assert.equal(v.list().length, 4);
    atomic(settings, JSON.stringify({ enabled: false }));
    await until(() => child.exitCode !== null);
    assert.equal(child.exitCode, 0);
  } finally {
    if (child.exitCode === null) child.kill();
  }
});
