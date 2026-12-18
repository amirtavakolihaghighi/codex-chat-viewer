'use strict';
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');
const { spawn } = require('node:child_process');

if (!isMainThread) {
  const lib = new (require('./library').Library)(workerData);
  parentPort.on('message', async ({ id, action, q }) => {
    try {
      const data = await lib.handle(action, q);
      parentPort.postMessage({ id, data });
    } catch (e) {
      parentPort.postMessage({ id, error: e.message });
    }
  });
  setInterval(() => {
    if (lib.get('auto', false)) {
      try {
        lib.backup(true);
      } catch (e) {
        console.error('Automatic backup:', e.message);
      }
    }
  }, 60000).unref();
} else {
  const args = process.argv.slice(2);
  const demo = args.includes('--demo');
  const home = path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'));
  const root = demo ? fs.mkdtempSync(path.join(os.tmpdir(), 'codex-demo-')) : null;
  const opts = demo
    ? { home: path.join(root, 'home'), data: path.join(root, 'viewer') }
    : {
        home,
        data: path.resolve(process.env.VIEWER_HOME || path.join(os.homedir(), '.codex-chat-viewer')),
        vault: process.env.VIEWER_VAULT,
      };
  opts.demo = demo;
  if (demo) require('../scripts/demo')(opts.home);
  if (args.includes('--background')) {
    const lib = new (require('./library').Library)(opts);
    const mode = args[args.indexOf('--background') + 1];
    if (!['enable', 'disable', 'status'].includes(mode))
      throw Error('Use --background enable, disable or status');
    const operation =
      mode === 'status' ? Promise.resolve() : lib.background.set(mode === 'enable', lib.vault.dir);
    operation
      .then(() => {
        const { available, enabled, running, checked, errors } = lib.background.status();
        console.log({ available, enabled, running, checked, errors });
      })
      .catch((e) => {
        console.error(e.message);
        process.exitCode = 1;
      })
      .finally(() => lib.db.close());
  } else if (args.includes('--backup')) {
    const lib = new (require('./library').Library)(opts);
    const result = lib.backup();
    console.log(result.log[0], result.warnings);
    process.exitCode = result.log[0].errors.length || result.warnings.length ? 1 : 0;
    lib.db.close();
  } else start(opts, demo);
}

function start(opts, demo) {
  const worker = new Worker(__filename, { workerData: opts });
  const pending = new Map();
  let seq = 0;
  function call(action, q) {
    return new Promise((resolve, reject) => {
      pending.set(++seq, { resolve, reject });
      worker.postMessage({ id: seq, action, q });
    });
  }
  worker.on('message', ({ id, error, data }) => {
    const p = pending.get(id);
    pending.delete(id);
    if (error) p.reject(Error(error));
    else p.resolve(data);
  });
  const token = crypto.randomBytes(24).toString('hex');
  let origin;
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    );
    const send = (code, data, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type });
      res.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    try {
      if ('http://' + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin))
        return send(403, { error: 'Invalid origin' });
      const url = new URL(req.url, origin),
        route = url.pathname;
      const resources = {
        '/': 'index.html',
        '/app.js': 'app.js',
        '/style.css': 'style.css',
        '/icons.js': 'icons.js',
      };
      if (req.method === 'GET' && Object.hasOwn(resources, route)) {
        const asset = resources[route];
        const str = fs.readFileSync(path.join(__dirname, '../public', asset), 'utf8');
        return send(
          200,
          str.replace('VIEWER_TOKEN', token).replace('DEMO_FLAG', String(demo)),
          (asset.endsWith('.html') ? 'text/html' : asset.endsWith('.css') ? 'text/css' : 'text/javascript') +
            '; charset=utf-8'
        );
      }
      if (req.method !== 'POST' || !route.startsWith('/api/') || req.headers['x-viewer'] !== token)
        return send(403, { error: 'Refresh the page to reconnect.' });
      const action = route.slice(5),
        parts = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > (action === 'import' ? 256 * 1024 * 1024 : 1024 * 1024)) throw Error('Request too large');
        parts.push(part);
      }
      const bytes = Buffer.concat(parts),
        q = action === 'import' ? bytes : JSON.parse(bytes.toString() || '{}');
      const result = await call(action, q);
      if (action === 'export') {
        res.setHeader('Content-Disposition', 'attachment; filename="conversation.' + q.format + '"');
        return send(200, result, 'application/octet-stream');
      }
      send(200, result);
    } catch (e) {
      send(400, { error: e.message });
    }
  });
  server.on('error', (e) => {
    console.error(e.message);
    process.exit(1);
  });
  server.listen(Number(process.env.PORT ?? 4318), '127.0.0.1', () => {
    origin = 'http://127.0.0.1:' + server.address().port;
    console.log('Codex Chat Viewer' + (demo ? ' · Demo' : '') + '  ' + origin);
    call('state').catch((e) => console.error(e.message));
    if (!process.env.NO_OPEN) {
      const win = process.platform === 'win32';
      const child = spawn(
        win ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
        win ? ['url.dll,FileProtocolHandler', origin] : [origin],
        { detached: true, stdio: 'ignore', windowsHide: true }
      );
      child.on('error', () => console.log('Open the address above in your browser.'));
      child.unref();
    }
  });
}
