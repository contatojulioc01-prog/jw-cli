const { FtpRemoteClient } = require('./ftp');
const { SshRemoteClient } = require('./ssh');

async function getRemoteClient(jwConfig, factories = {}) {
  if (!jwConfig || !jwConfig.remote) throw new Error('Configuração remota ausente no arquivo .jw.');
  const { protocol } = jwConfig.remote;
  let client;
  if (protocol === 'ssh') client = factories.ssh ? factories.ssh() : new SshRemoteClient();
  else if (protocol === 'ftp') client = factories.ftp ? factories.ftp() : new FtpRemoteClient();
  else throw new Error(`Protocolo remoto não suportado: ${protocol}`);
  try {
    await client.connect(jwConfig.remote);
    return client;
  } catch (error) {
    await client.disconnect().catch(() => {});
    throw error;
  }
}

module.exports = { getRemoteClient };
