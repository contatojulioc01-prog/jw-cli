const fs = require('fs/promises');
const path = require('path');
const ftp = require('basic-ftp');

class FtpRemoteClient {
  constructor(client = new ftp.Client(10000)) {
    this.client = client;
    this.connected = false;
    this.client.ftp.verbose = false;
  }

  async connect(config) {
    await this.client.access({
      host: config.host,
      port: config.port || 21,
      user: config.user,
      password: config.auth && config.auth.password,
      secure: false,
    });
    this.connected = true;
    return this;
  }

  assertConnected() {
    if (!this.connected) throw new Error('Cliente FTP não conectado.');
  }

  async uploadFile(localPath, remotePath) {
    this.assertConnected();
    const normalized = remotePath.replace(/\\/g, '/');
    const remoteDirectory = path.posix.dirname(normalized);
    const originalDirectory = await this.client.pwd();
    try {
      if (remoteDirectory !== '.') await this.client.ensureDir(remoteDirectory);
      await this.client.uploadFrom(localPath, path.posix.basename(normalized));
    } finally {
      await this.client.cd(originalDirectory);
    }
  }

  async uploadDirectory(localPath, remotePath, ignoreFilter) {
    this.assertConnected();
    const walk = async (localDirectory, remoteDirectory, relativeDirectory = '') => {
      const entries = await fs.readdir(localDirectory, { withFileTypes: true });
      entries.sort((left, right) => left.name.localeCompare(right.name));
      for (const entry of entries) {
        const relativePath = path.posix.join(relativeDirectory, entry.name);
        const ignored = typeof ignoreFilter === 'function'
          ? ignoreFilter(relativePath, entry)
          : Boolean(ignoreFilter && ignoreFilter.ignores && ignoreFilter.ignores(entry.isDirectory() ? `${relativePath}/` : relativePath));
        if (ignored) continue;
        const localEntry = path.join(localDirectory, entry.name);
        const remoteEntry = path.posix.join(remoteDirectory.replace(/\\/g, '/'), entry.name);
        if (entry.isDirectory()) await walk(localEntry, remoteEntry, relativePath);
        else if (entry.isFile()) await this.uploadFile(localEntry, remoteEntry);
      }
    };
    await walk(localPath, remotePath.replace(/\\/g, '/'));
  }

  async execCommand() {
    throw new Error('execCommand não é suportado via FTP — configure SSH no .jw para usar backup remoto rápido');
  }

  async downloadFile(remotePath, localPath) {
    this.assertConnected();
    await fs.mkdir(path.dirname(localPath), { recursive: true });
    await this.client.downloadTo(localPath, remotePath.replace(/\\/g, '/'));
  }

  async fileExists(remotePath) {
    this.assertConnected();
    try {
      await this.client.size(remotePath.replace(/\\/g, '/'));
      return true;
    } catch (error) {
      if (error.code === 550 || error.code === '550') return false;
      throw error;
    }
  }

  async deleteFile(remotePath) {
    this.assertConnected();
    await this.client.remove(remotePath.replace(/\\/g, '/'), true);
    return true;
  }

  async deleteDirectory(remotePath) {
    this.assertConnected();
    await this.client.removeDir(remotePath.replace(/\\/g, '/'));
    return true;
  }

  async list(remotePath) {
    this.assertConnected();
    const entries = await this.client.list(remotePath.replace(/\\/g, '/'));
    return entries.map((entry) => ({ name: entry.name, type: entry.isDirectory ? 'directory' : 'file', size: entry.size }));
  }

  async disconnect() {
    this.client.close();
    this.connected = false;
  }
}

module.exports = { FtpRemoteClient };
