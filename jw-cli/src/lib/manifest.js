const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { joinRemote } = require('./backup');

function manifestPath(jwConfig) {
  return joinRemote(jwConfig.remote.remotePath, jwConfig.manifestFile || 'jw-deploys.json');
}

function parseManifest(contents) {
  try {
    const manifest = JSON.parse(contents);
    if (!manifest || !Array.isArray(manifest.deploys)) throw new Error('campo deploys ausente');
    return manifest;
  } catch (error) {
    throw new Error(`manifest remoto inválido: ${error.message}`);
  }
}

function validateDeployInfo(deployInfo) {
  if (!deployInfo || typeof deployInfo !== 'object') throw new Error('dados do deploy ausentes');
  for (const field of ['id', 'date', 'protocol', 'deployedBy']) {
    if (typeof deployInfo[field] !== 'string' || !deployInfo[field]) throw new Error(`campo obrigatório inválido no deploy: ${field}`);
  }
  if (deployInfo.backupFile !== null
    && (typeof deployInfo.backupFile !== 'string' || !deployInfo.backupFile)) {
    throw new Error('campo obrigatório inválido no deploy: backupFile');
  }
  if (Number.isNaN(Date.parse(deployInfo.date))) throw new Error('data inválida nos dados do deploy');
  if (!Array.isArray(deployInfo.commitMessages) || deployInfo.commitMessages.some((message) => typeof message !== 'string')) {
    throw new Error('campo obrigatório inválido no deploy: commitMessages');
  }
  for (const field of ['filesUploaded', 'filesDeleted']) {
    if (!Number.isInteger(deployInfo[field]) || deployInfo[field] < 0) throw new Error(`campo obrigatório inválido no deploy: ${field}`);
  }
  if (!['ssh', 'ftp'].includes(deployInfo.protocol)) throw new Error(`protocolo inválido nos dados do deploy: ${deployInfo.protocol}`);
  return deployInfo;
}

async function readManifestVersion(remoteClient, jwConfig) {
  const remotePath = manifestPath(jwConfig);
  if (!await remoteClient.fileExists(remotePath)) {
    const raw = JSON.stringify({ deploys: [] });
    return { manifest: { deploys: [] }, version: createHash('sha256').update(raw).digest('hex') };
  }
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-manifest-read-'));
  const localPath = path.join(temporaryDirectory, 'manifest.json');
  try {
    await remoteClient.downloadFile(remotePath, localPath);
    const contents = await fs.readFile(localPath, 'utf8');
    return {
      manifest: parseManifest(contents),
      version: createHash('sha256').update(contents).digest('hex'),
    };
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function readManifest(remoteClient, jwConfig) {
  return (await readManifestVersion(remoteClient, jwConfig)).manifest;
}

function mergeDeploys(...deployLists) {
  const merged = new Map();
  for (const deploy of deployLists.flat()) {
    const key = deploy.id || JSON.stringify(deploy);
    if (!merged.has(key)) merged.set(key, deploy);
  }
  return [...merged.values()];
}

async function appendDeploy(remoteClient, jwConfig, deployInfo) {
  validateDeployInfo(deployInfo);
  const initial = await readManifestVersion(remoteClient, jwConfig);
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-manifest-write-'));
  const localPath = path.join(temporaryDirectory, 'manifest.json');
  try {
    let manifest = { deploys: mergeDeploys(initial.manifest.deploys, [deployInfo]) };
    await fs.writeFile(localPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    const latest = await readManifestVersion(remoteClient, jwConfig);
    if (latest.version !== initial.version) {
      manifest = { deploys: mergeDeploys(initial.manifest.deploys, latest.manifest.deploys, [deployInfo]) };
      await fs.writeFile(localPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    }
    await remoteClient.uploadFile(localPath, manifestPath(jwConfig));
    return manifest;
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

module.exports = { appendDeploy, manifestPath, mergeDeploys, parseManifest, readManifest, validateDeployInfo };
