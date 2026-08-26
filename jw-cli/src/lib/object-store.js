const fs = require('fs/promises');
const path = require('path');
const { createHash } = require('crypto');

function objectPath(rootPath, hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error(`hash de objeto inválido: ${hash}`);
  return path.join(rootPath, '.jwdata', 'objects', hash);
}

async function storeSnapshotObjects(rootPath, snapshot) {
  const directory = path.join(rootPath, '.jwdata', 'objects');
  await fs.mkdir(directory, { recursive: true });
  for (const [relativePath, expectedHash] of Object.entries(snapshot)) {
    const target = objectPath(rootPath, expectedHash);
    try {
      await fs.access(target);
      continue;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const contents = await fs.readFile(path.resolve(rootPath, ...relativePath.split('/')));
    const actualHash = createHash('sha256').update(contents).digest('hex');
    if (actualHash !== expectedHash) throw new Error(`o arquivo mudou durante o commit: ${relativePath}`);
    try {
      await fs.writeFile(target, contents, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

async function readObject(rootPath, hash) {
  try {
    return await fs.readFile(objectPath(rootPath, hash));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

module.exports = { objectPath, readObject, storeSnapshotObjects };
