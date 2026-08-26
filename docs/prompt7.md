
Prompt 7 — Manifest JSON de deploys no servidor

Implemente src/lib/manifest.js, mantendo <remotePath></remotepath>/<manifestFile></manifestfile> (padrão jw-deploys.json) atualizado:

json
{
  "deploys": [
    {
      "id": "uuid",
      "date": "2026-08-24T14:30:00Z",
      "commitMessages": ["mensagem 1", "mensagem 2"],
      "backupFile": "BKP/backup_20260824_143000.zip",
      "filesUploaded": 12,
      "filesDeleted": 1,
      "protocol": "ssh"
    }
  ]
}

Funções: readManifest(remoteClient, jwConfig) (baixa e faz parse; se não existir ainda, retorna { deploys: [] } sem erro); appendDeploy(remoteClient, jwConfig, deployInfo) (lê o manifest atual, adiciona a nova entrada, sobe a versão atualizada). Trate concorrência básica: antes de sobrescrever, releia o manifest pra checar se mudou entre a leitura inicial e a escrita (evitar sobrescrever deploys feitos por outra pessoa/máquina no meio tempo) — se detectar mudança, mescle os arrays em vez de sobrescrever.
