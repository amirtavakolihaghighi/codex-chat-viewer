# Contributing to Codex Chat Viewer

Bug reports and focused changes are welcome. Explain the problem first, especially for changes to native storage or the vault format. Use the private channel in [Security](SECURITY.md) for vulnerabilities.

## Run locally

Use Node.js 24 or newer. From a fresh clone run `npm ci`, then `npm run demo` to open a disposable library. On Windows use `npm.cmd` if PowerShell blocks the npm script. A normal start reads your real profile.

- `npm test`: Node's test runner, including an HTTP smoke test.
- `npm run check:ui`: synthetic browser workflow. Install Chrome or set CHROME to the executable. Never take screenshots of real data.
- `npm run check:native`: optional, requires a trusted local Codex installation and exercises a generated archive.
- `npm run package`: build the offline ZIP and optional VSIX. See [maintenance](docs/MAINTENANCE.md).

## Keep tests private and repeatable

Never use a real chat, vault, editor database, credentials, or viewer profile as a fixture. Generate records under a unique temporary directory. Pass isolated home/data/vault and editor roots explicitly; prefer demo mode. Do not install a sign-in helper in a test. Keep diagnostics free of prompts and personal paths.

Use CommonJS, two spaces, plain browser JavaScript and the existing lockfile. Add regression tests for failure paths as well as successful writes. Preserve original bytes and keep viewer-only changes separate from native operations. Update docs and the unreleased changelog with changes.

## Before pushing

Review the staged diff and images yourself. Run `npm run privacy -- --staged` before committing and `npm run privacy` before pushing. Enable the repository hook once per clone with `git config --local core.hooksPath .githooks` after reviewing it. Put optional additional strings to block in the ignored `.privacy-local`, one per line. Never put real examples in scanner tests. Git records your name, email and UTC offset permanently; use your GitHub noreply address for this project's history.

By submitting a contribution you agree to license it under the [MIT license](LICENSE).
