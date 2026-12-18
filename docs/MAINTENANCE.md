# Maintenance, verification and recovery

Read [the project record](PROJECT.md) for intent and vocabulary, [the user guide](../README.md) for everyday use and [architecture](ARCHITECTURE.md) for data flow. This guide describes version 1.0.0.

## What runs

| Component | Entry point | Lifetime and responsibility |
| --- | --- | --- |
| Browser | [HTML](../public/index.html), [app](../public/app.js), [styles](../public/style.css), [icons](../public/icons.js) | Hash routes, reader and dialogs, search, filters, project tools, vault health and activity. Browser storage holds theme, sidebar width, conversation-only mode and scroll positions. Closing it does not stop the server. |
| Viewer server | [main](../server/main.js) | Node 24+, IPv4 loopback, default `127.0.0.1:4318`. Serves fixed assets, forwards requests to a worker, optionally runs the server-only backup timer. A restart changes the request token; refresh open pages. |
| Library | [library](../server/library.js), [search worker](../server/search.js) | Owns the index, scan, cache invalidation, personal data, mappings, vault selection and API actions. An isolated worker scans cached text for each query, capped at 400 hits and 10 seconds. |
| Data adapters | [reader](../server/reader.js), [editor titles](../server/vscode-titles.js), [paths](../server/paths.js) | Discover and decode rollouts, reconcile titles and normalize local drive paths. Keep changes compatible with older files and missing catalogs. |
| Presentation and transfer | [renderer](../server/render.js), [vault](../server/vault.js) | Escaped and highlighted display, HTML/Markdown output, original bytes, content-addressed snapshots, ZIPs, import and verification. |
| Background backup | [manager](../server/background.js), [standalone watcher](../server/watch-backups.js) | Windows, non-demo only. An installed copy runs independently of the server, browser, editor and extension. No network listener. |
| Native bridge | [Codex adapter](../server/codex.js) | Optional native executable discovery and a bounded stdio unarchive operation. Independent of reading, searching and backing up. |
| Optional companion | [manifest](../extension/package.json), [commands](../extension/extension.js), [matches](../extension/matches.js) | Trusted local workspaces only. Connects to the viewer, shows workspace count and possible moved chats, opens the library or previews a reassignment. It neither starts the server nor performs background backup. |

## Data locations and ownership

Defaults below are relative to the current OS user, not the repository. Use absolute environment overrides. Give distinct Codex profiles distinct viewer homes. Do not copy real data into tests or publish it.

| Location | Ownership, contents and write policy |
| --- | --- |
| `CODEX_HOME`, default `~/.codex` | Codex owns `sessions/`, `archived_sessions/`, the newest numbered `state_*.sqlite` and `session_index.jsonl`. The viewer reads these. Only explicit native unarchive asks Codex to change native state. The helper does not edit Codex hooks or configuration. |
| `VSCODE_USER_DATA_DIR`, default Windows `%APPDATA%\Code` | Optional read-only title source: `User/globalStorage/agent-host.db`, then `agentSessionData/<host-id>/session.db` → `session_metadata` → `codex.threadId` when an ID translation is needed. Platform defaults are in the title adapter. |
| `VIEWER_HOME`, default `~/.codex-chat-viewer` | `library.sqlite`, including WAL sidecars while open. `threads` and `events` are derived; `prefs` stores selected vault, timer, logs, personal metadata, mappings and undo history. `notes` stores memory versions. **Do not delete the database to clear the cache.** |
| Memory inputs | Markdown under `memories/` and `memories_v2/` plus global `AGENTS.md` under Codex home. Up to 5,000,000 bytes per file. Changed content is captured when the viewer scans. The standalone transcript watcher does not archive these files. |
| Selected vault | Precedence: saved preference, `VIEWER_VAULT`, then `VIEWER_HOME/vault`. Changing it redirects future writes; it does not merge or move old copies. A user can choose a private folder inside the checkout. The root `vault/` is ignored and not packaged. Do not assume deleting a checkout is safe. |
| `VIEWER_HOME/background/` | Installed helper JS files, `settings.json` (installation ID, source profile, editor location and destination), `instance.sqlite` (single-writer lock), `status.json` (PID, heartbeat, latest errors and up to 50 entries). The installation has no dependency on the repository or npm modules at runtime, but still requires Node. |
| Current user's Windows Startup folder | One `Codex Chat Viewer Backup <hash>.lnk` per viewer home, using hidden PowerShell to launch the installed worker with the selected Node executable. Not a system service or a Codex hook. Disable via the manager before permanently removing the app. |

**Privacy:** the vault and SQLite data are plaintext. Full transcripts can contain secrets, private instructions, file contents and images. Redaction in shareable exports is a convenience, not a guarantee. A same-disk vault protects against missing originals, not disk failure. Copy the complete verified vault to a separate private device for hardware-loss protection. Never include a real profile, real screenshots, a vault, or credential files in a distribution.

## Internal contracts

The browser and companion fetch the viewer HTML to obtain the per-process token. Requests use `POST /api/<action>` with `X-Viewer` and a JSON body unless noted. Exact loopback Host and any supplied Origin must match. This API is internal, not an authenticated public service. Never proxy it onto a network.

| Action | Behavior |
| --- | --- |
| `state` / `refresh` | Initial or cached library state / force discovery, reindex changed sources and refresh memory versions. The vault page polls helper status while visible. A new backup is **not** a full live library refresh. |
| `chat` / `search` | Read by thread ID or snapshot key, optionally a full item at ordinal `n`. Search active indexed sources and selected backup-only versions, not every saved version. Normal previews limit text to 16,000 characters per item. |
| `meta` / `memory` | Update personal values for an ID / read a stored memory file at a specific timestamp. |
| `map` / `undo` | Preview IDs or a path prefix and target. The browser sends the reviewed plan on apply; stale plans are rejected. Undo restores the previous mapping set for the last operation. |
| `backup` / `auto` / `verify` | Manual scan and save / set the extra server timer / validate manifest names and distinct referenced block hashes. The verification count is **blocks**, not chats. |
| `background` / `backgroundStatus` | Enable or disable the Windows helper with `enabled` / read its heartbeat and log. Enabling installs the private copy and sign-in shortcut. No need to also turn on `auto`. |
| `vault` / `import` / `export` | Select a separate empty or compatible folder / upload raw viewer ZIP bytes / return HTML, Markdown, JSONL or ZIP bytes. A multi-file thread needs ZIP for all original bytes. |
| `unarchive` | Explicit native write for one eligible archived thread. Refuses ambiguous multi-file or backup-only cases. The native timeout is 30 seconds; always rescan after uncertain results. |

### Snapshot invariants

- Read each original segment and check size and modification time against discovery. Chunk at 1 MiB. Under `objects/` each SHA-256 key names its bytes; repeated blocks are reused. Existing objects are verified before reuse.
- A `snapshots/<sha256>.json` manifest records ID, title, recorded workspace, updated/saved timestamps, archive flag, segment names, sizes, ordered chunk hashes, chain cutoffs, order, signature and import flag. Equal signatures avoid redundant saves. Publish via temporary file and rename, manifest last. Interrupted writes can leave unreferenced blocks. There is no automatic garbage collection.
- Snapshot listings sort by save time. When an original is absent the library selects by recorded conversation update time. An imported older copy can therefore be the most recently **saved** without becoming the default conversation. All valid versions can still be opened.
- A transfer ZIP contains a single-thread or multi-thread manifest and the original segment bytes, not the entire vault history. Validate checksums, IDs, order and cutoffs; never extract arbitrary entry names. Limits: 511 segments, 512 MiB expanded, 256 MiB ZIP, 1 MiB manifest. Imports add versions; they do not overwrite live files or register threads in an editor.

### How the Windows helper behaves

1. Enable starts a detached worker immediately and installs sign-in startup. A SQLite write lock prevents duplicate workers for one viewer home. A running process is considered healthy only with a matching installation/vault, a live PID and a check less than 150 seconds old. Check the error field as well.
2. The worker watches both transcript roots recursively. A change schedules a scan after about 200 ms. It rediscovers sources and reads appended JSONL records by byte offset. Complete prompt, non-commentary answer, completion, interruption, compaction and rewrite events can trigger snapshots. Duplicate records can resolve to one save. The displayed reason is a batch summary, not an audit of every message.
3. Initial and 60-second catch-up scans handle missed events and changed file state, including changes between prompts. Incomplete trailing lines are deferred during incremental detection. Failed saves remain pending. Retry delays start at 500 ms and back off to 30 seconds. If the helper was stopped, a later scan can recover what still exists, not overwritten intermediate states.
4. The worker checks settings about once a second to pick up a vault change or stop. Disable removes the shortcut and signals shutdown; it never deletes saved versions. Re-enable to refresh the installed files after changing helper code, Node location or profile configuration. Restarting only the HTTP server does **not** update the installed copy.

## Runbook

From the project root in PowerShell, use `npm.cmd` if local policy blocks the PowerShell npm shim. Other shells can use `npm`. For the offline ZIP, the runtime modules are bundled. From source, run `npm.cmd ci` to install dependencies if needed.

```powershell
node --version
npm.cmd run background -- status      # No viewer server needed
npm.cmd start                         # Viewer; stop this console with Ctrl+C
```

| Symptom or goal | What to do |
| --- | --- |
| Existing viewer or port in use | Try [the local viewer](http://127.0.0.1:4318/) first. Use one viewer per data directory. Do not kill unrelated Node processes. After a server restart, reload the page for a fresh token. Match extension setting `codexViewer.port` to `PORT`. |
| Background backup stopped | Check **Backup vault → Prompt & answer backups** or the status command. Verify Node 24+, access to the selected vault and the intended profile. Use **Restart helper** or `npm.cmd run background -- enable`. To stop it use `npm.cmd run background -- disable`. It runs under a signed-in Windows user, not while the machine is off. |
| Missing prompt or stale chat | Check whether the client persisted a local rollout in this profile. Compare the latest version and log, allow a catch-up scan, then refresh the library. A cloud-only, unsaved or remote-only message cannot be recovered locally. Manual save is `npm.cmd run backup`. |
| Missing or unexpected title | Clear any personal display title. Refresh after an editor rename. Check the editor data root and whether the catalog resolves the same Codex thread. Never substitute fuzzy matching. |
| Folder unavailable | Check that the local drive is mounted and the folder still exists. Do not edit historical JSONL to remove a namespace prefix. For a real move, preview a viewer reassignment, inspect destinations and apply. Undo in reassignment history. |
| Disconnected vault or failed verification | Reconnect the original destination first. Preserve the affected copies. Verify again; recover damaged or missing data from a known-good independent copy. Do not delete blocks or manifests to suppress a warning. A matching checksum does not authenticate the source. |
| Move the vault or profile | Turn off the helper, stop the server, and copy the **whole** vault, not just manifests. For personal settings also preserve the complete closed viewer data directory. Do not start a copied helper against stale machine paths. Select the destination, verify and re-enable on the new machine. Keep the source until checked. |
| Restore or continue | For backup-only, read/export from the vault. For a supported native archive, use the explicit unarchive action and refresh. Review resume/fork commands before running them. No direct SQL edits, fake registrations or silent transcript copies. |

## Validation and packaging

| Command | What it exercises |
| --- | --- |
| `npm.cmd test` | [Library](../test/library.test.js), [transfer](../test/transfer.test.js) and [background](../test/background.test.js) tests. Synthetic data, including byte cutoffs, titles, extended paths, mapping undo, corruption, ZIP validation, HTTP checks, retries, prompt/answer events, retarget and stop. |
| `npm.cmd run check:ui` | [Browser smoke test](../scripts/browser.js) launches [demo data](../scripts/demo.js) on a temporary port, checks reader, controls, search, bookmarks, mappings, export, backup/verify and a narrow viewport. Requires Chrome/Edge or `CHROME`. Demo intentionally does not install a helper. |
| `npm.cmd run check:native` | [Disposable native test](../scripts/native-check.js) uses the detected Codex executable and a synthetic archive in a temporary profile. Does not verify every client or native registration scenario. |
| `npm.cmd run package` | [Package builder](../scripts/package.js) also runs the [VSIX builder](../scripts/package-extension.js). The ZIP uses an allowlist of source, docs, scripts, tests, runtime dependencies, launchers, license, manifests and companion. Inspect archive entries for accidental personal data before distributing. |

Use synthetic fixtures and screenshots. Verify both snapshot contents **and** status; a green process indicator alone is insufficient. A sign-in shortcut test does not simulate a reboot.

## Publishing a release

Review the staged privacy report, licenses, screenshots and [changelog](../CHANGELOG.md). Check that app, lockfile, companion and native client versions agree. Test a clean clone. Push main and wait for CI on that exact commit. Create an annotated version tag only on a passing commit; never move a published tag. The [release workflow](../.github/workflows/release.yml) builds from that tag, checks the extracted demo, and publishes both files with SHA256SUMS. Check downloads independently after publication.
