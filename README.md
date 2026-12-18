# Codex Chat Viewer

Lost a command in a long Codex chat, moved a project, or want a copy before archiving? **Codex Chat Viewer** lets you search local conversations, read just the questions and answers, and save independent versions without an OpenAI API key. It does not import ChatGPT web history or relocate VS Code registrations.

[![CI](https://github.com/amirtavakolihaghighi/codex-chat-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/amirtavakolihaghighi/codex-chat-viewer/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![Version 1.0.0](https://img.shields.io/badge/version-1.0.0-green)](https://github.com/amirtavakolihaghighi/codex-chat-viewer/releases/latest)

![Conversation library with synthetic data](docs/library.png)

## Start

1. Install [Node.js](https://nodejs.org/) 24 or newer. Use a current patched release.
2. Download **codex-chat-viewer-1.0.0.zip** from [Releases](https://github.com/amirtavakolihaghighi/codex-chat-viewer/releases/latest), not the automatic source archive. Extract the whole ZIP. It includes runtime dependencies, not Node itself.
3. On Windows double-click **start.cmd**. On macOS/Linux run **sh start.sh** in the extracted folder. Keep the console running and open [127.0.0.1:4318](http://127.0.0.1:4318). Stop with Ctrl+C. Closing the browser alone does not stop the server.

The normal launcher indexes local data in plaintext. To try it with made-up conversations first, run `npm run demo` instead. See [Security](SECURITY.md) before sharing exports.

From source (requires Git and npm):

```sh
git clone https://github.com/amirtavakolihaghighi/codex-chat-viewer.git
cd codex-chat-viewer
npm ci
npm start
# Or, instead of npm start, try a separate synthetic library:
npm run demo
```

If the port is occupied, use a different PORT. For example, in PowerShell: `$env:PORT='4320'; npm start`. Use the exact numeric loopback address, not localhost. Only run one viewer per data directory.

## Set up another Windows PC with its own chats

1. Use the Windows account that runs Codex on that machine. Install Node.js and extract the release as above. Do **not** copy another PC's vault, viewer database, Codex profile or Startup shortcut. This is a separate library, not a sync connection.
2. Start the viewer, open **Help & settings** and confirm the Codex home. Click **Refresh** and check a known local chat and project. For a nonstandard profile, set `CODEX_HOME` and, if needed, `VSCODE_USER_DATA_DIR` before starting the viewer and enabling the helper. See [Data and privacy](#data-and-privacy).
3. In **Backup vault → Change folder**, pick a private, always-connected empty folder outside the app, Codex profile and source repositories. Prefer a separate physical drive. Select **Back up now**, then **Verify copies**. Check for scan warnings and errors.
4. Choose **Enable background backup**. Wait for **Running** and check for errors. Leave the additional one-minute server timer off. Stop the viewer with Ctrl+C, send a harmless test prompt in local Codex and wait for its answer. After a minute, reopen the viewer and check the new saved version for both messages. Check again after your next Windows sign-in.
5. Optional: install the [VS Code companion](#optional-vs-code-companion) on that PC for workspace commands. Title lookup and backups work without the companion. Native unarchive and CLI handoffs need a compatible local Codex installation. There is no need to reassign folders unless they have actually moved.

The Windows helper runs while you are signed in, even with the viewer closed. Re-enable it after updating its code, changing your Node location or switching profiles. On macOS/Linux use manual backups or the server timer; the standalone sign-in installer is Windows-only.

## Quick tour

Chat titles follow the local VS Code Agents window when its catalog can be matched by thread ID. Click **Refresh** after renaming a chat there. A display title you set in the viewer takes priority; clear it to follow VS Code again. When no match exists, the viewer uses the native Codex name or falls back to the opening prompt. For Insiders or portable VS Code, set `VSCODE_USER_DATA_DIR` to the directory containing `User` and `agentSessionData`.

- **Conversations** lists main threads, including native archives. Agent threads have their own tab. Click a star to collect favorites. Drag the sidebar edge to resize it. Switch theme from the header.
- **Reading:** toggle Conversation only to hide progress and tools. Expand steps individually or all at once. Large items start with a preview. The pinned question/answer jumps back to that message. Your browser remembers the reading position. Bookmark individual items or edit a private display title, notes and tags. These do not modify Codex.
- **Search:** press / for full-text search across the indexed library, including the selected version of backup-only chats. Match case, whole words or regular expressions. Search is limited to 400 message hits and 10 seconds per query. Raw developer instructions and private reasoning are not rendered. Use Filters on the main library for model, tag, project, date, errors and client.
- **Files** lists structured changes by conversation. **File history** looks across projects. Edits made through shell scripts may not have a recorded patch. This is not a Git history or rollback engine.
- **Family** connects available parent and child threads and shows their time spans, including idle time. **Details** and **Analytics** show available activity, model and token counts. Totals can overlap across inherited histories; missing measurements show zero. These are not bills.
- **Memories** reads Markdown under the two local memory directories and global AGENTS.md, up to 5 MB per file. Changed versions are stored in the viewer database at scan time. The comparison shows added and removed unique lines, not moved lines or counts. It does not expose a memory database or enable memory generation.
- **Refresh** rescans. To get new chats or changes made by another browser, click the refresh icon. Windows background backups work even with both the browser and viewer server closed.

![Reading a synthetic chat](docs/reader.png)

## Backups and recovery

1. Open **Backup vault**. Optionally select an empty directory on another drive or an existing viewer vault. Switching vaults leaves previous copies in their original location.
2. Select **Back up now**, then **Verify copies**. Check scan warnings and backup errors. On Windows choose **Enable background backup** for prompt and answer backups. The separate one-minute checkbox only runs while the viewer server is running. Both are off by default. For a one-shot manual backup without the UI, run `npm run backup`.
3. The vault stores immutable SHA-256 chunks and version manifests. A growing transcript shares unchanged chunks. Original segments are preserved, including extra history segments. No credentials file, external image folder, workspace contents or full Codex database is copied. Transcripts themselves can contain credentials and embedded images.
4. If an original disappears, the latest available copy by recorded update time appears in **Backup only**. All versions remain readable from the vault. To move the vault, turn off background backup, stop the viewer, copy the complete folder including both objects and snapshots, select it on the new computer, and verify. Re-enable background backup if desired. Keep the viewer data folder too for personal notes, mappings and memory versions.
5. Native **Archived** is not a backup. On compatible single-file native archives, **Actions → Unarchive in Codex** first saves a vault copy, then asks the installed Codex app server to unarchive the original. It starts Codex with its own local configuration and can change native files and indexes. This is the only native write operation offered. The viewer never rewrites VS Code's registration database. A permanently deleted chat restored into this viewer is not automatically resumable in Codex.

### Windows background backup

Enabling starts a local Node helper immediately and adds a shortcut to your Windows Startup folder for future sign-ins. It watches the local Codex session and archive files. When Codex writes a prompt or final answer, the helper saves the changed conversation to the selected vault. Nearby writes can share one version. A catch-up scan runs at startup and once a minute for missed changes. Unsaved messages and cloud-only sessions cannot be captured. No Codex hooks are changed, no port is opened, and the viewer can stay closed.

Check **Backup vault → Prompt & answer backups** for status, last check and errors. Changing the vault redirects new backups without moving old versions. **Turn off background backup** stops the helper and removes the sign-in shortcut without deleting backups. The helper runs from a private copy under the viewer data folder; re-enable after updating the app or changing the Node installation. The same controls work without starting the server:

```sh
npm run background -- enable
npm run background -- status
npm run background -- disable
```

### Export and transfer

**Export:** choose HTML for an offline reader with dark mode and browser print/PDF, Markdown for text, JSONL for one original file, or ZIP for every segment. Conversation-only and optional best-effort redaction apply to HTML/Markdown, not raw backups. Review every export before sharing. External images are not fetched. Large exports are assembled in memory.

**Transfer:** export a single thread, a project, or all indexed chats. Import the viewer's ZIP in Backup vault on the destination. This creates vault versions, never replaces live chats, and does not include personal labels, previous snapshots, or mapping preferences. Limits: 511 segments, 512 MiB expanded, 256 MiB ZIP. Split large libraries by project or copy the vault instead.

## Moved projects

**Projects → Reassign** changes a group in the viewer; **Actions → Reassign** changes one chat. **Move projects** replaces an old folder prefix and preserves relative paths. Supply existing local destinations, review the plan, then apply. **Reassignment history** undoes the last operation. File paths in historical output stay intact. These operations never move your files, change sandbox permissions or rewrite any transcript.

**Actions** also offers VS Code links and copyable resume/fork commands using the mapped working directory. Review before running. The CLI must have access to the same Codex profile. These are handoffs, not a guarantee of persistent relocation, native registration or client compatibility.

## Optional VS Code companion

Start the viewer, then use **Extensions → … → Install from VSIX** and select the package under dist. Build it from source with `npm run package:extension`. Only install builds you trust. In a trusted local workspace the extension checks the running viewer, shows a chat count and flags same-name missing folders. Use the status bar or the **Codex Chat Viewer** commands. Reassignment always previews; it affects only the viewer. Set `codexViewer.port` if you changed the port. No marketplace publication or automatic installation.

## Data and privacy

| Setting | Default |
| --- | --- |
| CODEX_HOME | ~/.codex |
| VIEWER_HOME | ~/.codex-chat-viewer |
| VIEWER_VAULT | vault under VIEWER_HOME, unless a folder was saved in settings |
| CODEX_BIN | Auto-detect Codex on PATH or in the OpenAI VS Code extension |
| PORT | 4318 |
| NO_OPEN | Set to 1 to skip launching a browser |

Use absolute paths and separate viewer data folders for different profiles. The viewer sees local files accessible to the current OS user, not cloud-only sessions, unrelated ChatGPT web chats, or inaccessible remote environments. It does not filter local transcripts by the signed-in account. Use only on trusted, single-user machines. The app binds to loopback, checks Host and Origin and requires a random request token. This is not an authentication boundary against other local processes. Do not proxy or expose the server. No telemetry or remote content loading. External links, launcher installs, and manually invoked Codex operations are separate from offline viewing.

The SQLite search cache contains plaintext messages and tool output. The cache and vault are **not encrypted**. Keep them outside version control and public sync folders. Backups have no automatic retention limit. Verify and monitor disk usage. If a folder is temporarily disconnected, reconnect it before triggering backups. The viewer never intentionally deletes a vault version.

## Development

Maintainer-led project; focused contributions and bug reports are welcome. Read [Contributing](CONTRIBUTING.md) and the [changelog](CHANGELOG.md).

- `npm test` — synthetic reader, metadata, vault, transfer, security and mapping tests.
- `npm run check:ui` — launches a synthetic server and headless Chrome/Edge. Set CHROME to a browser executable if needed.
- `npm run check:native` — verifies native unarchive with a generated rollout in a temporary Codex home. Requires Codex. Does not use real chats.
- `npm run package` — packages the local app, sources and VS Code companion, excluding local data. Run npm ci first.

## Project documentation

- [Project record](docs/PROJECT.md) — request history, definitions, decisions and Claude comparison.
- [Architecture](docs/ARCHITECTURE.md) — discovery, decoding, storage and background checkpoints.
- [Maintenance and recovery](docs/MAINTENANCE.md) — code map, internal API, runbook, tests and packaging.

Based on the MIT-licensed [Claude Chat Relocator](https://github.com/amirtavakolihaghighi/claude-chat-relocator) project by Amir Tavakoli Haghighi. See [third-party notices](THIRD_PARTY_NOTICES.md). Independent project, not affiliated with OpenAI. [MIT license](LICENSE).
