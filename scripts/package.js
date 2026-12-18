'use strict';
require('./package-extension');
const Zip = require('adm-zip');
const path = require('node:path');
const p = require('../package.json');
const zip = new Zip();
const root = p.name + '-' + p.version;
// Never recurse through the checkout: it can contain a private vault or handoff.
for (const dependency of Object.keys(p.dependencies)) {
  const folder = 'node_modules/' + dependency;
  // Ship runtime modules and licenses, not upstream examples, docs or source maps.
  const dest = root + '/' + folder;
  zip.addLocalFolder(folder, dest, (entry) => {
    const name = entry.replaceAll('\\', '/').slice(dest.length + 1);
    if (/^(?:LICENSE(?:\.md)?|package\.json)$/.test(name)) return true;
    if (dependency === 'marked') return name === 'lib/marked.cjs';
    if (dependency === 'highlight.js') return /^lib\/.*\.js$/.test(name);
    return name.endsWith('.js');
  });
}
for (const file of [
  'docs/ARCHITECTURE.md', 'docs/MAINTENANCE.md', 'docs/PROJECT.md',
  'docs/library.png', 'docs/reader.png',
  'public/app.js', 'public/icons.js', 'public/index.html', 'public/style.css',
  'extension/package.json', 'extension/extension.js', 'extension/matches.js',
  'server/background.js', 'server/codex.js', 'server/library.js', 'server/main.js',
  'server/paths.js', 'server/reader.js', 'server/render.js', 'server/search.js',
  'server/vault.js', 'server/vscode-titles.js', 'server/watch-backups.js',
  'test/background.test.js', 'test/library.test.js', 'test/transfer.test.js',
  'scripts/browser.js', 'scripts/demo.js', 'scripts/native-check.js',
  'scripts/package.js', 'scripts/package-extension.js', 'scripts/privacy.js',
  'scripts/check-package.js', '.github/workflows/release.yml', '.githooks/pre-push',
  'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'THIRD_PARTY_NOTICES.md',
  'package.json',
  'package-lock.json',
  'README.md',
  'LICENSE',
  'start.cmd',
  'start.sh',
  '.gitignore',
])
  zip.addLocalFile(file, path.posix.join(root, path.posix.dirname(file)));
zip.addLocalFile('dist/' + root + '.vsix', root + '/dist');
zip.writeZip('dist/' + root + '.zip');
console.log('Packaged ' + root);
