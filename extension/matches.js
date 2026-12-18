'use strict';
const path = require('node:path');
const norm = (x) => (process.platform === 'win32' ? path.normalize(x).toLowerCase() : path.normalize(x));
function matches(threads, root) {
  const here = threads.filter((x) => x.cwd && norm(x.cwd) === norm(root));
  const candidates = threads.filter(
    (x) =>
      x.cwd &&
      x.issues.includes('Folder unavailable') &&
      path.basename(norm(x.cwd)) === path.basename(norm(root))
  );
  return { here, candidates };
}
module.exports = { matches };
