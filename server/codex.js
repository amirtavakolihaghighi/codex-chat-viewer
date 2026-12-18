'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { uuid } = require('./reader');

function binary() {
  const ext = path.join(os.homedir(), '.vscode', 'extensions');
  const exe = process.platform === 'win32' ? 'codex.exe' : 'codex';
  const candidates = [process.env.CODEX_BIN];
  for (const dir of (process.env.PATH || '').split(path.delimiter))
    if (path.isAbsolute(dir)) candidates.push(path.join(dir, exe));
  if (fs.existsSync(ext))
    for (const d of fs
      .readdirSync(ext)
      .filter((n) => n.startsWith('openai.chatgpt-'))
      .sort()
      .reverse()) {
      const root = path.join(ext, d, 'bin');
      if (fs.existsSync(root))
        for (const arch of fs.readdirSync(root)) candidates.push(path.join(root, arch, exe));
    }
  return candidates.find((x) => x && path.isAbsolute(x) && fs.existsSync(x) && fs.statSync(x).isFile());
}

// One local stdio connection. Never issue a model turn, shell request or
// approval. The operation name is fixed, not forwarded from the browser.
function unarchive(home, id) {
  const cmd = binary();
  if (!cmd || !uuid.test(id)) throw Error('Native Codex executable or thread ID unavailable.');
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, ['app-server', '--stdio'], {
      cwd: home,
      env: { ...process.env, CODEX_HOME: home },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const timer = setTimeout(() => finish(Error('Codex timed out. Refresh before retrying.')), 30000);
    function finish(err, value) {
      clearTimeout(timer);
      child.kill();
      if (err) reject(err);
      else resolve(value);
    }
    function send(data) {
      child.stdin.write(JSON.stringify(data) + '\n');
    }
    child.on('error', finish);
    child.stdin.on('error', finish);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Codex stopped before confirming. Refresh to check the result.'));
    });
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.error) return finish(Error(msg.error.message || 'Codex rejected the request'));
      if (msg.id === 1 && msg.result) {
        send({ method: 'initialized', params: {} });
        send({ id: 2, method: 'thread/unarchive', params: { threadId: id } });
      } else if (msg.id === 2 && msg.result) {
        finish(null, msg.result.thread?.id);
      }
    });
    send({
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'codex_chat_viewer', title: 'Codex Chat Viewer', version: '1.0.0' } },
    });
  });
}
module.exports = { binary, unarchive };
