# Codex Chat Viewer — project record

Start with the [user guide](../README.md), [architecture](ARCHITECTURE.md) and [maintenance and recovery](MAINTENANCE.md).

## How the design evolved

| Stage | Request or observation | Decision and result |
| --- | --- | --- |
| 1. Research | Read the sibling Claude Chat Relocator source and documentation. Identify differences, limits and Codex-specific opportunities before writing code. | Keep the reading and preservation experience. Adapt to Codex's thread IDs, segmented history and separate editor metadata instead of copying Claude's folder-renaming strategy. |
| 2. Build | Build a local library without a cloud service. | Delivered a local browser application, independent backup vault, reversible project mappings, reader, search, agent and file views, export/import, memory versions, optional VS Code companion, tests and offline package. The research-only phase ended here. |
| 3. Correct titles | A long prompt appeared where the owner expected the short VS Code Agents title. | Read the editor's local catalog and resolve the backing Codex ID. Explicit viewer labels still win. Refresh picks up editor-side renames. No text or path guessing. |
| 4. Correct paths | Several valid Windows workspaces displayed `\\?\` and looked missing. Removing the prefix manually appeared to fix one. | Normalize drive-absolute extended paths in the viewer, including old mappings. Do not repair each chat by hand, change original transcript bytes or reinterpret device/network paths as local drives. |
| 5. Continuous protection | Keep up with prompts **and** answers when the viewer is closed. | Added an independent Windows helper with sign-in startup, controls, status, retry and catch-up. No changes to existing Codex hooks. The old server timer remains optional. |

## What the terms mean

| Term | Meaning in this project |
| --- | --- |
| Codex home | Local profile containing rollouts, indexes, settings and optional memories. Not the viewer's data directory. Not a cloud chat API. |
| Thread / conversation | One logical Codex chat identified by its native UUID. A VS Code **host session ID** can be different. A title or a workspace is not an identifier. |
| Rollout / segment | One newline-delimited JSON transcript file. A thread can have several. A record is not necessarily a visible message. |
| Head / chain / history base | The selected current segment; the ordered segments needed to read its inherited history; the pointer to a predecessor and its exclusive byte cutoff. Bytes are not character counts. Extra segments can exist outside the chain. |
| Turn / prompt / answer / progress | A turn begins with user input. A structured assistant message marked `final_answer` is an answer; commentary is progress. A tool event, completion marker, interrupt or compaction is not itself an assistant answer. |
| Agent / family | A spawned subagent and the available related threads, reconstructed from parent, spawn and fork metadata. A fork need not be a subagent. Missing relatives cannot be synthesized. |
| Workspace / CWD / mapping | The recorded working directory, versus an optional viewer-side replacement for grouping and continuation. A mapping does not move files, retarget a running agent, or grant access. |
| Live / native archived / backup only | A locally discoverable transcript; a thread Codex itself has archived; a saved thread with no discoverable original. A native archive is **not** a second copy. A missing mount can temporarily make a chat look backup-only. |
| Vault / object / snapshot | A separate folder; a block named by its SHA-256 digest; a manifest describing a complete thread version, its ordered blocks and the chain boundaries. The manifest hash is the version key, not the thread ID. |
| Saved / verified / current | Saved means at least one version exists. Verification checks manifest and referenced object integrity. Neither proves the latest unsaved turn was captured. Compare saved time and content when freshness matters. |
| Memory / personal annotation | A version of a local Codex Markdown file; or viewer-only data such as notes, display title, tags, favorites and bookmarks. Both live in viewer SQLite, not in raw transcript backups. |
| Refresh / back up / transfer / unarchive | Re-index local data; create independent versions; move copies via the viewer ZIP format; ask native Codex to move an eligible native archive back to active history. These are separate operations. |

## Comparison with Claude Chat Relocator

The reference is [Claude Chat Relocator](https://github.com/amirtavakolihaghighi/claude-chat-relocator), especially its README, architecture, help and archive/relocation implementation. It is not a runtime dependency. The comparison below describes those two implementations, not a claim about all versions of either client.

| User need | Claude reference | Codex implementation and reason |
| --- | --- | --- |
| Read a long conversation | Fold steps, pin questions and answers, select conversation-only, search and export. | Same goals; use Codex structured item phases, legacy event fallback, commands, patches, images, agent links and interrupted turns. Never infer an answer by its prose. |
| Locate a moved project | Repair a path-encoded project folder and associated native references. | Codex stores dated, ID-based rollouts and has separate native/editor indexes. Renaming a folder alone would not relocate a chat. Preview and undo mappings inside the viewer; offer VS Code links and copyable resume/fork commands. |
| Keep past versions | Growing Claude transcripts can replace older copies; memory history is versioned. | Keep immutable versions, including shorter or changed histories and additional segments. Share unchanged blocks. Track memory versions separately on viewer scans. |
| Save automatically | The reference uses a Claude reply hook. | Watch persisted prompt and answer records. This also covers clients sharing the same local home, avoids per-client hook configuration and trust changes, and does not depend on a pre-write prompt callback. It does require one local background process. |
| Recover a conversation | The reference can put an archived file back where its client looks. | A saved copy always remains useful in the viewer if intact. Only compatible **native** archives get the Codex unarchive action. A deleted native registration cannot be reconstructed reliably by copying a file. |
| Transfer and explore | Archive management, project repair and memory comparison. | Add versioned multi-segment ZIPs, agent/fork relationships, cross-chat structured file history, model and token summaries, and editor title matching by ID. Arbitrary Claude archives are not Codex imports. |

## Implementation decisions and alternatives

1. **Local-first rather than an account service.** No model or API key is needed to read chats. It can only see accessible local profiles, not ordinary ChatGPT web history, inaccessible remote workspaces or cloud-only activity. Do not infer the owning account from which account is logged in today.
2. **Portable Node application, no frontend build step.** Node 24 provides SQLite, filesystem, crypto, HTTP and workers. A plain browser UI keeps the ZIP simple. Markdown, syntax highlighting and ZIP support use pinned dependencies. A separate VSIX adds convenience but is not required.
3. **Treat native data as input.** Discover active and archived files even when indexes are missing. Use the highest numbered state database if readable and the local session index for metadata. Follow history boundaries rather than concatenate files. Show warnings rather than silently invent missing history.
4. **Decode once for display, keep original bytes for preservation.** Prefer completed structured items over duplicate response records. Use older event formats as a fallback. Preserve command output, recorded diffs and statuses. The reader does not display raw reasoning or developer instructions. Raw backups can contain records the UI omits.
5. **Editor identity before prompt text.** A personal viewer override takes priority for display. Otherwise prefer the matching VS Code title, then native name, session-index name, native title, agent nickname, first user text and finally an untitled label. For a main Agent Host chat, a user-renamed session wins over a generated summary. Child chats use their own titles. Map via the host catalog or its backing session database. Never join by similar text, time or folder. Portable/Insiders installations may need `VSCODE_USER_DATA_DIR`. A private schema change should degrade to fallback titles, not break the library.
6. **Normalize only a known Windows namespace.** `\\?\C:\Work` becomes `C:\Work` for display, checks and handoffs. Do not strip arbitrary leading slashes, convert `\\?\UNC\…` or modify source records. Mapped targets must be existing, absolute local folders. Missing-project suggestions are hints, not authority to change data.
7. **Separate personal changes from native state.** Profiles hold an SQLite index and preferences. Mappings and history change transactionally. A bulk prefix move preserves descendants, verifies destinations and supports undo. The browser checks that the preview still matches. The companion asks before applying. Continue commands are displayed for review, not executed.
8. **One narrow native operation.** For an eligible single-file native archive, check identity and destination, save a vault copy, invoke the local Codex app-server over stdio for `thread/unarchive`, then rescan and verify. No general command broker, direct native SQL repair or automatic rewriting of VS Code registrations. If confirmation fails, rescan before retrying.
9. **Content-addressed backups instead of overwriting.** A modified tail cannot destroy the earlier snapshot. Verify existing blocks on reuse; publish the manifest last. Hashes detect corruption, not provenance or encryption. Imports use validated viewer bundles and never extract arbitrary entry paths into live profiles. No automatic pruning or silent conflict resolution.
10. **Separate trigger from storage.** Manual, timer and standalone backups use the same vault writer. The helper is installed as a private copy rather than executing the project checkout at sign-in. It watches disk changes and groups nearby writes. A periodic scan covers missed notifications. The UI shows health and recent activity; the helper does not serve the UI, update memory notes or run prompts.
11. **Bound expensive and untrusted work.** Indexing runs off the HTTP thread; regex search gets its own terminable worker. Large messages have previews. Escape raw HTML, limit image rendering, and keep remote embeds off. Loopback and a per-process token discourage unintended browser requests but are not authentication against local programs.
12. **No promise beyond the evidence.** File history covers recorded structured changes, not all shell writes or Git history. Token records and inherited threads can overlap. Bookmarks use item positions and can shift after rewrites. A verified vault is not a complete profile backup or guaranteed native resume point.
