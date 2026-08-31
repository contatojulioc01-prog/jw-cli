const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { Client } = require('ssh2');

function expandHome(filePath) {
  if (filePath === '~') return os.homedir();
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) return path.join(os.homedir(), filePath.slice(2));
  return filePath;
}

function callSftp(sftp, method, ...args) {
  return new Promise((resolve, reject) => {
    sftp[method](...args, (error, result) => (error ? reject(error) : resolve(result)));
  });
}

class SshRemoteClient {
  constructor(client = new Client()) {
    this.client = client;
    this.sftp = null;
    this.connected = false;
    this.lastError = null;
    this.client.on('error', (error) => { this.lastError = error; });
  }

  async connect(config) {
    const options = {
      host: config.host,
      port: config.port || 22,
      username: config.user,
      readyTimeout: 10000,
    };
    if (config.auth && config.auth.type === 'key') {
      options.privateKey = await fs.readFile(expandHome(config.auth.keyPath));
    } else {
      options.password = config.auth && config.auth.password;
    }

    await new Promise((resolve, reject) => {
      const onError = (error) => { cleanup(); reject(error); };
      const onReady = () => { cleanup(); resolve(); };
      const cleanup = () => {
        this.client.removeListener('error', onError);
        this.client.removeListener('ready', onReady);
      };
      this.client.once('error', onError);
      this.client.once('ready', onReady);
      this.client.connect(options);
    });
    this.sftp = await new Promise((resolve, reject) => {
      this.client.sftp((error, sftp) => (error ? reject(error) : resolve(sftp)));
    });
    this.connected = true;
    return this;
  }

  assertConnected() {
    if (!this.connected || !this.sftp) throw new Error('Cliente SSH não conectado.');
  }

  async ensureDirectory(remoteDirectory) {
    this.assertConnected();
    const normalized = remoteDirectory.replace(/\\/g, '/').replace(/\/$/, '') || '/';
    if (normalized === '/' || normalized === '.' || /^[A-Za-z]:$/.test(normalized)) return;
    try {
      const stats = await callSftp(this.sftp, 'stat', normalized);
      if (!stats.isDirectory()) throw new Error(`O caminho remoto não é uma pasta: ${normalized}`);
      return;
    } catch (error) {
      if (error.code !== 2 && error.code !== 'ENOENT') throw error;
    }
    const parent = path.posix.dirname(normalized);
    if (parent !== normalized) await this.ensureDirectory(parent);
    await callSftp(this.sftp, 'mkdir', normalized);
  }

  async uploadFile(localPath, remotePath) {
    this.assertConnected();
    const normalized = remotePath.replace(/\\/g, '/');
    await this.ensureDirectory(path.posix.dirname(normalized));
    if (Buffer.isBuffer(localPath) || localPath instanceof Uint8Array) {
      await callSftp(this.sftp, 'writeFile', normalized, localPath);
      return;
    }
    await callSftp(this.sftp, 'fastPut', localPath, normalized);
  }

  async uploadDirectory(localPath, remotePath, ignoreFilter) {
    this.assertConnected();
    await this.ensureDirectory(remotePath);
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
        if (entry.isDirectory()) {
          await this.ensureDirectory(remoteEntry);
          await walk(localEntry, remoteEntry, relativePath);
        } else if (entry.isFile()) {
          await this.uploadFile(localEntry, remoteEntry);
        }
      }
    };
    await walk(localPath, remotePath.replace(/\\/g, '/'));
  }

  async execCommand(command) {
    if (!this.connected) throw new Error('Cliente SSH não conectado.');
    return new Promise((resolve, reject) => {
      this.client.exec(command, (error, stream) => {
        if (error) return reject(error);
        let stdout = '';
        let stderr = '';
        stream.on('data', (chunk) => { stdout += chunk.toString(); });
        stream.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
        stream.once('error', reject);
        stream.once('close', (code, signal) => resolve({ stdout, stderr, code, signal }));
      });
    });
  }

  async downloadFile(remotePath, localPath) {
    this.assertConnected();
    await fs.mkdir(path.dirname(localPath), { recursive: true });
    await callSftp(this.sftp, 'fastGet', remotePath.replace(/\\/g, '/'), localPath);
  }

  async fileExists(remotePath) {
    this.assertConnected();
    try {
      await callSftp(this.sftp, 'stat', remotePath.replace(/\\/g, '/'));
      return true;
    } catch (error) {
      if (error.code === 2 || error.code === 'ENOENT') return false;
      throw error;
    }
  }

  async deleteFile(remotePath) {
    this.assertConnected();
    try {
      await callSftp(this.sftp, 'unlink', remotePath.replace(/\\/g, '/'));
      return true;
    } catch (error) {
      if (error.code === 2 || error.code === 'ENOENT') return false;
      throw error;
    }
  }

  async deleteDirectory(remotePath) {
    this.assertConnected();
    try {
      await callSftp(this.sftp, 'rmdir', remotePath.replace(/\\/g, '/'));
      return true;
    } catch (error) {
      if (error.code === 2 || error.code === 'ENOENT') return false;
      throw error;
    }
  }

  async list(remotePath) {
    this.assertConnected();
    const entries = await callSftp(this.sftp, 'readdir', remotePath.replace(/\\/g, '/'));
    return entries.map((entry) => ({
      name: entry.filename,
      type: entry.attrs && entry.attrs.isDirectory() ? 'directory' : 'file',
      size: entry.attrs ? entry.attrs.size : undefined,
    }));
  }

  async disconnect() {
    if (this.client) this.client.end();
    this.sftp = null;
    this.connected = false;
  }
}

module.exports = { SshRemoteClient, callSftp, expandHome };
