function computeDiff(oldSnapshot = {}, newSnapshot = {}) {
  const added = [];
  const modified = [];
  const deleted = [];

  for (const filePath of Object.keys(newSnapshot).sort()) {
    if (!Object.prototype.hasOwnProperty.call(oldSnapshot, filePath)) added.push(filePath);
    else if (oldSnapshot[filePath] !== newSnapshot[filePath]) modified.push(filePath);
  }
  for (const filePath of Object.keys(oldSnapshot).sort()) {
    if (!Object.prototype.hasOwnProperty.call(newSnapshot, filePath)) deleted.push(filePath);
  }

  return { added, modified, deleted };
}

function hasChanges(diff) {
  return diff.added.length > 0 || diff.modified.length > 0 || diff.deleted.length > 0;
}

module.exports = { computeDiff, hasChanges };
