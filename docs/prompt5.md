
Prompt 5 — Sistema de backup no servidor

Implemente src/lib/backup.js, exportando createBackup(remoteClient, jwConfig):

Nunca apaga backups anteriores — sempre cria um arquivo novo.
Nome: backup_AAAAMMDD_HHmmss.<formato></formato> (formato de jwConfig.backup.format), salvo em <remotePath></remotepath>/<backup.folder>/.
Se a pasta de backup não existir no servidor, crie antes — e nunca inclua a própria pasta BKP dentro do backup (evitar backup recursivo).
Se protocol === 'ssh': use execCommand pra compactar direto no servidor. Se os === 'linux': zip -r BKP/backup_TIMESTAMP.zip . -x "BKP/*" (ou tar equivalente pro formato). Se os === 'windows': PowerShell via SSH, Compress-Archive -Path * -DestinationPath BKP\backup_TIMESTAMP.zip -Force excluindo a pasta BKP. Se o comando de compactação não existir no servidor, caia pro fallback do item 5, avisando no console.
Se protocol === 'ftp' (ou fallback do item 4): baixe todo o conteúdo atual de remotePath (exceto BKP) pra uma pasta temporária local, compacte com archiver, suba o resultado pra <remotePath></remotepath>/<backup.folder>/, apague a pasta temporária ao final.
Retorne o nome/caminho do backup criado (vai ser registrado no manifest, prompt 7).
Se a criação do backup falhar por qualquer motivo, o push deve ser ABORTADO — nunca faça upload de arquivos novos sem um backup válido do estado anterior. Erro claro explicando o motivo.
