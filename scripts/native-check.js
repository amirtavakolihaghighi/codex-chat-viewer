'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { randomUUID } = require('node:crypto'),
  assert = require('node:assert/strict');
const { binary } = require('../server/codex');
const { Library } = require('../server/library');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-native-'));
const id = randomUUID(),
  stamp = new Date().toISOString();
const dir = path.join(home, 'archived_sessions');
fs.mkdirSync(dir);
const file = path.join(dir, 'rollout-' + stamp.slice(0, 19).replaceAll(':', '-') + '-' + id + '.jsonl');
const row = (type, payload) => JSON.stringify({ timestamp: stamp, type, payload }) + '\n';
fs.writeFileSync(
  file,
  row('session_meta', {
    id,
    cwd: home,
    timestamp: stamp,
    originator: 'codex_cli_rs',
    source: 'cli',
    cli_version: '0.170.0',
    model_provider: 'openai',
  }) +
    row('response_item', {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: 'Synthetic restore test' }],
    })
);
if (!binary()) throw Error('A local Codex executable is required.');
console.log('Testing in a disposable profile.');
const lib = new Library({ home, data: path.join(home, 'viewer'), codeRoot: null });
lib
  .restoreArchived(id)
  .then((result) => {
    assert.equal(result.versions[0].id, id);
    assert(!fs.existsSync(file));
    assert(
      fs.readdirSync(path.join(home, 'sessions'), { recursive: true }).some((x) => x.endsWith(id + '.jsonl'))
    );
    console.log('Restored synthetic rollout through Codex.');
  })
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
