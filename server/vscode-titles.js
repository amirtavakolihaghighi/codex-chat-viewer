'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');

function defaultCodeRoot() {
  if (process.env.VSCODE_USER_DATA_DIR) return path.resolve(process.env.VSCODE_USER_DATA_DIR);
  if (process.platform === 'win32')
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData/Roaming'), 'Code');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library/Application Support/Code');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Code');
}

// An idle SQLite database may have neither WAL nor SHM. Avoid creating
// sidecars in VS Code's storage. Use normal read-only mode for live WALs.
function readDatabase(file, query) {
  const uri = fs.existsSync(file + '-wal') ? file : pathToFileURL(file).href + '?immutable=1';
  const db = new DatabaseSync(uri, { readOnly: true });
  try {
    return query(db);
  } finally {
    db.close();
  }
}

function displayTitles(root, ids) {
  const titles = new Map();
  if (!root || !ids.size) return titles;
  const catalog = path.join(root, 'User/globalStorage/agent-host.db');
  if (!fs.existsSync(catalog)) return titles;
  let chats;
  try {
    chats = readDatabase(catalog, (db) =>
      db
        .prepare(
          `
      SELECT c.storage_resource, c.owner_session_uri, c.chat_order,
             json_extract(c.provider_data, '$.sessionId') AS host_id,
             json_extract(c.metadata, '$.data.summary') AS title,
             json_extract(s.payload, '$.data.summary') AS session_title,
             json_extract(s.payload, '$.data.titleSource') AS session_source
      FROM chats_v2 c JOIN sessions_v2 s ON c.owner_session_uri = s.session_uri
      WHERE s.provider = 'codex' AND NOT c.tombstoned
        AND json_valid(c.metadata) AND json_valid(s.payload) AND json_valid(c.provider_data)
      ORDER BY s.modified_time DESC
    `
        )
        .all()
    );
  } catch {
    // Agent Host is optional and its private schema changes between versions.
    return titles;
  }
  for (const chat of chats) {
    const main = chat.chat_order === 0;
    const sessionTitle = main && typeof chat.session_title === 'string' ? chat.session_title.trim() : '';
    const chatTitle = typeof chat.title === 'string' ? chat.title.trim() : '';
    const title = (chat.session_source === 'user' && sessionTitle) || chatTitle || sessionTitle;
    if (!title) continue;

    // Host session IDs and Codex thread IDs are generally different. Never
    // associate by workspace, prompt or timestamp, even when they look unique.
    const host = chat.host_id || chat.storage_resource?.replace(/^codex:\//, '');
    if (typeof host !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(host)) continue;
    let id = host;
    if (!ids.has(id)) {
      try {
        const file = path.join(root, 'agentSessionData', host, 'session.db');
        if (!fs.existsSync(file)) continue;
        id = readDatabase(
          file,
          (db) => db.prepare("SELECT value FROM session_metadata WHERE key = 'codex.threadId'").get()?.value
        );
      } catch {
        continue;
      }
    }
    if (ids.has(id) && !titles.has(id)) titles.set(id, title);
  }
  return titles;
}

module.exports = { defaultCodeRoot, displayTitles };
