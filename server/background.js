'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { atomic } = require('./vault');
const { hash } = require('./reader');

function read(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

// Arguments are passed through environment variables, not interpolated into
// PowerShell source. The login shortcut applies only to the current user.
function startupShortcut(dir, enable) {
  const startup = path.join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/Startup');
  const shortcut = path.join(startup, 'Codex Chat Viewer Backup ' + hash(dir).slice(0, 10) + '.lnk');
  if (!enable) {
    fs.rmSync(shortcut, { force: true });
    return;
  }
  fs.mkdirSync(startup, { recursive: true });
  const shell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const quote = (s) => "'" + s.replaceAll("'", "''") + "'";
  const args =
    '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -Command "& ' +
    quote(process.execPath) +
    ' ' +
    quote(path.join(dir, 'watch-backups.js')) +
    '"';
  const script = `
    $ErrorActionPreference='Stop'
    $link=(New-Object -ComObject WScript.Shell).CreateShortcut($env:CCV_LINK)
    $link.TargetPath=$env:CCV_SHELL
    $link.Arguments=$env:CCV_ARGS
    $link.WorkingDirectory=$env:CCV_DIR
    $link.Description='Back up local Codex prompts and answers without the viewer server'
    $link.Save()
  `;
  execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    timeout: 15000,
    env: { ...process.env, CCV_LINK: shortcut, CCV_SHELL: shell, CCV_ARGS: args, CCV_DIR: dir },
  });
}

class Background {
  constructor(data, home, codeRoot, demo) {
    this.dir = path.join(data, 'background');
    this.settings = path.join(this.dir, 'settings.json');
    this.statusFile = path.join(this.dir, 'status.json');
    this.home = home;
    this.codeRoot = codeRoot;
    this.available = process.platform === 'win32' && !demo;
  }
  status() {
    if (!this.available) return { available: false };
    const config = read(this.settings);
    if (!config?.enabled) return { available: true, enabled: false };
    const status = read(this.statusFile);
    const s = status?.id === config.id && status.vault === config.vault ? status : null;
    let running = false;
    if (s && Date.now() - s.checked < 150000) {
      try {
        process.kill(s.pid, 0);
        running = true;
      } catch {}
    }
    return {
      available: true,
      enabled: true,
      running,
      checked: s?.checked,
      log: s?.log || [],
      errors: s?.errors || [],
    };
  }
  retarget(vault) {
    if (!this.available) return;
    const config = read(this.settings);
    if (config?.enabled) atomic(this.settings, JSON.stringify({ ...config, vault }));
  }
  async set(enabled, vault) {
    if (!this.available) throw Error('Background backup requires a local Windows profile.');
    if (this.busy) throw Error('Background backup settings are being changed.');
    this.busy = true;
    try {
      const previous = read(this.settings);
      if (!enabled) {
        startupShortcut(this.dir, false);
        atomic(this.settings, JSON.stringify({ enabled: false }));
        return;
      }
      fs.mkdirSync(vault, { recursive: true, mode: 0o700 });
      const config = { enabled: true, id: randomUUID(), home: this.home, codeRoot: this.codeRoot, vault };
      // Install a private, dependency-free copy, not a startup entry pointing
      // at a mutable project checkout or a temporary extracted ZIP.
      for (const module of ['watch-backups', 'vault', 'reader', 'paths', 'vscode-titles']) {
        const file = module + '.js';
        atomic(path.join(this.dir, file), fs.readFileSync(path.join(__dirname, file)));
      }
      startupShortcut(this.dir, true);
      atomic(this.settings, JSON.stringify(config));
      try {
        for (let i = 0; i < 100; i++) {
          if (i % 10 === 0) {
            const child = spawn(process.execPath, [path.join(this.dir, 'watch-backups.js')], {
              cwd: this.dir,
              windowsHide: true,
              stdio: 'ignore',
              detached: true,
            });
            child.on('error', () => {});
            child.unref();
          }
          await new Promise((resolve) => setTimeout(resolve, 200));
          if (this.status().running) return;
        }
        throw Error('The background backup helper did not start. Check the vault and viewer data folder.');
      } catch (e) {
        atomic(this.settings, JSON.stringify(previous || { enabled: false }));
        if (!previous?.enabled) startupShortcut(this.dir, false);
        throw e;
      }
    } finally {
      this.busy = false;
    }
  }
}
module.exports = { Background };
