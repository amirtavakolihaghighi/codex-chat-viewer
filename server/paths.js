'use strict';

// Codex can serialize a Windows drive path using the extended-length namespace.
// Only unwrap drive-absolute paths. UNC shares and device paths are not local drives.
function workspacePath(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/^\\\\\?\\(?=[a-z]:\\)/i, '');
}

module.exports = { workspacePath };
