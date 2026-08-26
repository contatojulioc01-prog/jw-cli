const { getRemoteClient } = require('./remote');
const { expandHome } = require('./remote/ssh');

function describeConnectionError(error) {
  const code = error && error.code;
  const message = String(error && error.message ? error.message : error).toLowerCase();
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || message.includes('getaddrinfo')) return new Error('host não encontrado');
  if (code === 'ETIMEDOUT' || message.includes('timed out') || message.includes('timeout')) return new Error('tempo limite de conexão excedido');
  if (code === 'EACCES' || code === 530 || code === '530' || message.includes('authentication') || message.includes('permission denied') || message.includes('login incorrect')) {
    return new Error('falha de autenticação; verifique usuário e credenciais');
  }
  if (code === 'ECONNREFUSED') return new Error('conexão recusada pelo servidor');
  if (code === 'ENOENT') return new Error('arquivo de chave privada não encontrado');
  return new Error(error && error.message ? error.message : 'erro de conexão desconhecido');
}

async function testRemoteConnection(remote, options = {}) {
  let client;
  try {
    client = await getRemoteClient({ remote }, options.factories);
  } catch (error) {
    throw describeConnectionError(error);
  } finally {
    if (client) await client.disconnect().catch(() => {});
  }
}

function testSshConnection(remote, options) {
  return testRemoteConnection({ ...remote, protocol: 'ssh' }, options);
}

function testFtpConnection(remote, options) {
  return testRemoteConnection({ ...remote, protocol: 'ftp' }, options);
}

module.exports = { describeConnectionError, expandHome, testFtpConnection, testRemoteConnection, testSshConnection };
