
### Prompt 4 — Camada de conexão remota (SSH + FTP)

Crie uma camada de abstração que esconda a diferença de protocolo do resto do código:

1. `src/lib/remote/ssh.js` (usando `ssh2`), com métodos em Promise: `connect(config)`, `uploadFile(localPath, remotePath)` (via SFTP), `uploadDirectory(localPath, remotePath, ignoreFilter)` (recursivo, cria pastas remotas que faltam), `execCommand(command)` (executa comando shell remoto, retorna stdout/stderr — vai ser usado no backup), `downloadFile(remotePath, localPath)`, `fileExists(remotePath)`, `disconnect()`.
2. `src/lib/remote/ftp.js` (usando `basic-ftp`) com a MESMA assinatura, exceto `execCommand`, que deve existir mas lançar erro claro: `"execCommand não é suportado via FTP — configure SSH no .jw para usar backup remoto rápido"`.
3. `src/lib/remote/index.js` com `getRemoteClient(jwConfig)`, que lê `jwConfig.remote.protocol` e retorna a instância certa já conectada.
4. Crie um comando temporário `jw config test-connection` que usa essa camada só pra conectar, listar o conteúdo de `remotePath` e desconectar — valida os dois protocolos antes de seguir pro backup/push.
