'use strict';
const vscode = require('vscode');
const path = require('node:path');
const http = require('node:http');
const { matches } = require('./matches');

function origin() {
  const port = vscode.workspace.getConfiguration('codexViewer').get('port', 4318);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid viewer port.');
  return 'http://127.0.0.1:' + port;
}
function request(url, token, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      { method: token ? 'POST' : 'GET', headers: token ? { 'x-viewer': token } : {}, timeout: 15000 },
      (res) => {
        res.setEncoding('utf8');
        let text = '';
        res.on('data', (part) => (text += part));
        res.on('end', () =>
          res.statusCode === 200
            ? resolve(text)
            : reject(Error('Viewer request failed. Refresh your library.'))
        );
        res.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(Error('Viewer did not respond.')));
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
async function connect() {
  const base = origin(),
    html = await request(base);
  const token = html.match(/<meta name="viewer" content="([a-f0-9]{48})"/)?.[1];
  if (!token) throw Error('No Codex Chat Viewer detected at ' + base);
  return async (action, q = {}) => JSON.parse(await request(base + '/api/' + action, token, q));
}
function activate(context) {
  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
  bar.command = 'codexViewer.open';
  bar.text = '$(comment-discussion) Codex chats';
  bar.show();
  const open = (id) =>
    vscode.env.openExternal(
      vscode.Uri.parse(origin() + (id ? '#project/' + encodeURIComponent(id) : '#home'))
    );
  async function run(mode) {
    try {
      const api = await connect();
      const roots = (vscode.workspace.workspaceFolders || [])
        .filter((f) => f.uri.scheme === 'file')
        .map((f) => f.uri.fsPath);
      let root = roots[0];
      if (mode !== 'startup' && roots.length > 1) {
        root = await vscode.window.showQuickPick(roots, { title: 'Choose workspace folder' });
        if (!root) return;
      }
      const state = await api(mode === 'startup' ? 'state' : 'refresh');
      if (!root) {
        if (mode !== 'startup') await open();
        return;
      }
      const { here, candidates } = matches(state.threads, root);
      bar.text =
        '$(comment-discussion) ' + here.length + ' Codex chats' + (candidates.length ? ' $(warning)' : '');
      bar.tooltip = root + ' · ' + candidates.length + ' possible moved chats';
      if (mode === 'open') return open(here[0]?.id);
      if (mode === 'reassign') {
        const groups = [...new Set(state.threads.map((x) => x.cwd).filter((x) => x && x !== root))];
        const from = await vscode.window.showQuickPick(groups, { title: 'Choose the old project folder' });
        if (!from) return;
        const ids = state.threads.filter((x) => x.cwd === from).map((x) => x.id);
        const plan = await api('map', { ids, target: root });
        if (
          (await vscode.window.showWarningMessage(
            'Reassign ' + plan.length + ' chats in the viewer only?',
            {
              modal: true,
              detail: from + '\n→ ' + root + '\nNative files will not change. Undo in Projects.',
            },
            'Reassign'
          )) === 'Reassign'
        ) {
          await api('map', { ids, target: root, apply: true });
          await run('startup');
          await open(ids[0]);
        }
      } else if (candidates.length || mode === 'check') {
        const action = await vscode.window.showInformationMessage(
          here.length +
            ' chats for ' +
            path.basename(root) +
            '. ' +
            candidates.length +
            ' possible matches in missing folders.',
          'Browse',
          'Reassign…'
        );
        if (action === 'Browse') await open(here[0]?.id);
        if (action === 'Reassign…') await run('reassign');
      }
    } catch (e) {
      bar.tooltip = 'Start the local Codex Chat Viewer to check this workspace.';
      if (mode !== 'startup')
        vscode.window.showErrorMessage('Start Codex Chat Viewer on ' + origin() + '. ' + e.message);
    }
  }
  context.subscriptions.push(
    bar,
    ...['open', 'check', 'reassign'].map((x) =>
      vscode.commands.registerCommand('codexViewer.' + x, () => run(x))
    )
  );
  if (vscode.workspace.getConfiguration('codexViewer').get('checkOnStartup')) run('startup');
}
module.exports = { activate };
