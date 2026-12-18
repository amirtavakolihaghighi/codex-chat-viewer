# Security and privacy

Report vulnerabilities privately through [GitHub's security advisory form](https://github.com/amirtavakolihaghighi/codex-chat-viewer/security/advisories/new). Include the version and minimal steps using invented data. Never attach credentials, actual chats, databases or vaults. Do not post exploit details in public issues. Security fixes target the latest release.

## Trust boundaries

- Run only on a trusted single-user machine. The viewer binds to IPv4 loopback, checks Host and Origin, and requires a random token from its start page. Any local process able to fetch that page can obtain the token. There is no user authentication or TLS. Never proxy, tunnel or expose the port.
- The viewer reads local Codex sessions, archives, indexes, Markdown memories, global instructions and optionally VS Code title databases. The viewer SQLite database, vault, exports and browser storage are not encrypted. Transcripts may include credentials, tool output and images. Redaction is incomplete. Protect local permissions and avoid public sync folders.
- Only import trusted viewer bundles. Checksums check integrity, not authorship. Large messages, regexes and archives can consume resources. Inspect exported content before sharing or opening links.
- Reassignment and personal notes stay in viewer storage. Resume and fork commands are copied, not run. Explicit native unarchive runs the detected Codex executable and can change native files and indexes. Check the executable and profile first.
- Enabling Windows background backup installs a per-user Startup shortcut and a private copy of the watcher. It runs without a network listener. Disable it in Backup vault before uninstalling. Removing the viewer folder alone does not stop it.
- Normal viewing requires no cloud account or API key. Source installs can download npm dependencies. Only run trusted builds and install the optional VSIX in trusted workspaces.
