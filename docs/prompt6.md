
### Prompt 6 — `jw push`: orquestração completa

Implemente `jw push` (aceite `jw deploy` como alias):

1. Verifica se existe `.jw` — senão, erro pedindo `jw init`.
2. Verifica se há commit local com `pushed: false` — se não houver nenhum, avisa "nada para enviar, rode jw commit primeiro" e para.
3. Conecta via `getRemoteClient`.
4. Chama `createBackup` — se falhar, aborta tudo sem subir nada.
5. Sobe só os arquivos `added`/`modified` do(s) commit(s) pendente(s) (não reenvia o projeto inteiro, exceto no primeiro push, que sobe tudo que passar pelo `.jwignore`). Arquivos `deleted` são removidos no servidor.
6. Ao final com sucesso, marca os commits pendentes como `pushed: true` e registra `lastPush: { date, backupFile, commitIds: [...] }` em `.jwdata/state.json`.
7. Atualiza o manifest no servidor (prompt 7).
8. Mostra resumo: arquivos enviados, arquivos deletados, nome do backup gerado, horário.
9. Se a conexão cair no meio do upload, mostre claramente quais arquivos chegaram a ser enviados antes da falha (facilita reenvio manual) e NÃO marque os commits como `pushed: true`.
