# Implementation notes

## Read path

The HTTP entry point binds to IPv4 loopback. A worker owns the viewer's SQLite database. Discovery walks sessions and archived_sessions, reads the latest numbered Codex state database read-only when available, and consults session_index.jsonl. It does not write to the VS Code Agent Host catalog. The optional extension queries the same local viewer over HTTP.

The first session_meta ID identifies a logical chat, not each file or every nested session_meta record. Prefer the indexed rollout; otherwise use the newest segment. Follow history_base references within the thread by filename suffix, reading each ancestor only up to the exact byte offset. Missing, cyclic and out-of-range references are marked. Extra files remain part of a raw backup. This is a best-effort decoder for evolving formats, not a complete implementation of all Codex migrations.

Completed structured items take priority over duplicated response records. Older rollouts fall back to event messages and call IDs. Structured final_answer phases, patch status, tool activity and per-response usage are recorded where present. Very long base64-like runs may be omitted from displayed text. Exact bytes remain available in raw exports. Absent attachments cannot be recovered. An item bookmark is an ordinal; it may shift when the underlying history is reverted or replaced.

The index caches parsed data by source metadata, size, path and modification time. A changed thread is rebuilt transactionally; a stable one is reused. Preview responses limit individual texts to 16,000 characters, not the number of items. Regular expression scans run in a disposable worker. A large conversation, image-heavy thread or ZIP can still use substantial RAM.

## Writes and recovery

Memory versions use a strictly increasing timestamp per file. When two changed scans share a millisecond or the clock moves back, the next version uses the previous timestamp plus one millisecond. Unchanged content does not create another version.

Viewer settings and versioned memory notes live in the viewer database, not in Codex. Reassignments and their undo history commit together. Vault snapshots reference SHA-256-addressed 1 MiB blocks written through temporary files. Save publishes the manifest last. Interrupted writes can leave unused blocks; verification checks referenced blocks and manifest names. Hashes check integrity, not origin. Only open trusted backups. A failed transfer can leave already published snapshots, but never replaces a live thread.

Archive snapshots are independent of Codex archive state. The native integration is intentionally narrow: stdio initialization, thread/unarchive and confirmation via a new scan. It has no endpoint for arbitrary protocol methods, executing prompts, deleting threads or editing native database rows. A failed native request may have already changed state; rescan before retrying.

## Background checkpoints

On Windows, the optional [installer](../server/background.js) copies the dependency-free [worker](../server/watch-backups.js) and its local modules to the viewer profile. It starts the worker immediately and registers a per-user Startup shortcut. The worker has no HTTP listener and does not load the viewer search database. A SQLite write lock prevents two workers for the same profile. Atomic settings control vault changes and shutdown; status includes a heartbeat, errors and a bounded activity log, not message content.

Recursive filesystem notifications are hints, not trusted file paths. After a short delay, the worker discovers local rollouts, reads appended records from byte offsets and checks for user messages, final assistant messages, turn completion, interruption and compaction. It backs up original segments, not the parsed text. Concurrent writes are retried. An initial and one-minute reconciliation catches up after sign-in, dropped events or a disconnected vault. Notifications can be coalesced; the vault is a history of saved file states, not a record of every keystroke or streaming token.

## Compatibility

The format is inferred from local VS Code Agent Host and OpenAI extension rollouts plus synthetic fixtures. A distinct history format, app-only metadata or an unsupported multi-file dependency may need additional adapters. Native unarchive was exercised with synthetic single-file sessions; that does not verify how every editor registers a restored chat. Official references: [Codex App Server](https://developers.openai.com/codex/app-server) and [CLI](https://developers.openai.com/codex/cli/reference).
