# jw CLI

Consulte o [Guia completo de instalação e uso](../docs/GUIA_COMPLETO.md).

`jw` é um CLI de deploy incremental via SSH/SFTP ou FTP. Ele rastreia arquivos localmente, cria um backup do servidor antes de cada envio e mantém um manifest remoto dos deploys.

## Requisitos e instalação

- Node.js 20 ou mais recente
- Acesso SSH ou FTP ao servidor
- Para backup remoto rápido via SSH: `zip` ou `tar` no Linux, ou PowerShell no Windows

```bash
npm install
npm link
jw --help
```

Também é possível executar sem o link global:

```bash
node bin/jw.js --help
```

## Passo a passo

Na raiz do projeto que será publicado:

```bash
jw init
jw status
jw commit -m "Primeira publicação"
jw push --dry-run
jw push
```

O `init` solicita protocolo, host, porta, usuário, autenticação, caminho remoto, pasta de destino e opções de backup. No primeiro `jw push` via SSH, o deploy é concluído antes de executar `pm2 list`; depois, o CLI permite selecionar um processo existente ou criar outro com `pm2 start` e salva o ID escolhido no projeto.

## Comandos

| Comando | Descrição |
| --- | --- |
| `jw init` | Cria `.jw`, `.jwignore` e `.jwdata/state.json`. |
| `jw status` | Mostra arquivos adicionados, modificados e removidos desde o último commit. |
| `jw diff` | Mostra as diferenças de conteúdo antes do próximo commit. |
| `jw commit -m "mensagem"` | Registra todas as alterações locais em um snapshot. |
| `jw log` | Lista commits do mais recente ao mais antigo e indica se já foram enviados. |
| `jw push` | Cria backup, envia commits pendentes, atualiza o manifest e o estado local. |
| `jw deploy` | Alias de `jw push`. |
| `jw push --dry-run` | Exibe backup, uploads e remoções planejados sem conectar ao servidor. |
| `jw restore <backup>` | Restaura pelo nome/caminho do backup ou ID do deploy. |
| `jw prune --older-than 90d` | Remove backups com mais de 90 dias, somente sob chamada explícita. |
| `jw prune --older-than 90d --dry-run` | Lista backups antigos sem remover. |
| `jw config` | Exibe `.jw` formatado e mascara senhas. |
| `jw config set remote.host 192.168.1.50` | Altera uma chave específica da configuração. |
| `jw config test-connection` | Conecta e lista o conteúdo do caminho remoto. |
| `jw --verbose <comando>` | Exibe stack trace completo caso ocorra um erro. |

Valores de `config set` que sejam JSON são convertidos para o tipo correspondente:

```bash
jw config set remote.port 2222
jw config set deployPath '["api/publish","web/publish"]'
jw config set deployFolder api-prod
jw config set pm2.process controles-api
jw config set postDeployCommands '["npm i","npm run build"]'
jw config set backup.format '"zip"'
```

Textos comuns, como endereços e caminhos, podem ser informados sem aspas JSON.

O `jw init` também solicita o nome do responsável. Em projetos existentes, defina-o com `jw config set identity.name seu-nome`.

## Arquivo `.jw`

Exemplo com SSH e chave privada:

```json
{
  "deployPath": [
    "backend/Controles.API/publish"
  ],
  "deployFolder": "api-prod",
  "remote": {
    "protocol": "ssh",
    "host": "192.168.1.50",
    "port": 22,
    "user": "deploy",
    "auth": {
      "type": "key",
      "keyPath": "~/.ssh/id_rsa"
    },
    "remotePath": "/var/www/minha-app",
    "os": "linux"
  },
  "backup": {
    "folder": "BKP",
    "format": "tar.gz"
  },
  "pm2": {
    "process": "controles-api"
  },
  "postDeployCommands": [
    "npm i",
    "npm run build"
  ],
  "manifestFile": "jw-deploys.json"
}
```

Autenticação por senha usa:

```json
"auth": {
  "type": "password",
  "password": "minha-senha"
}
```

Para FTP, defina `remote.protocol` como `ftp` e normalmente use a porta `21`. Senhas são armazenadas no arquivo `.jw`; proteja suas permissões e nunca o versione. O comando `jw config` mostra `********` no lugar da senha.

`deployPath` aceita uma ou mais pastas relativas à raiz do projeto. Somente os arquivos dentro delas entram em `status`, `diff`, `commit` e `push`. O prefixo local é removido e o conteúdo é enviado diretamente para `<remotePath>/<deployFolder>`. Por exemplo, `backend/Controles.API/publish/api.dll`, com `deployFolder` igual a `api-prod`, vira `/var/www/minha-app/api-prod/api.dll`. Se duas pastas produzirem o mesmo caminho remoto, o deploy é interrompido antes da conexão. Projetos antigos sem `deployFolder` continuam enviando diretamente para `remotePath`.

No primeiro `jw push` via SSH, se `pm2.process` ainda não existir, o JW conclui o deploy, mostra `pm2 list` e pergunta qual processo deve executar. O ID selecionado ou criado é salvo em `pm2.process`. Nos pushes seguintes, o JW executa `pm2 stop <processo>` antes do backup e `pm2 start <processo>` após concluir o deploy. Se o deploy falhar depois da parada, o CLI tenta iniciar o processo novamente. Esse recurso não é oferecido em configurações FTP.

No fim do `jw init`, o comando pós-deploy predefinido `npm i` é apresentado com as opções `S - Sim` e `N - Não`. A última opção permite digitar um comando específico. Os escolhidos são guardados em `postDeployCommands` e executados na ordem selecionada, dentro de `<remotePath>/<deployFolder>`, depois dos uploads e antes do `pm2 start`. Nenhum comando vem habilitado por padrão. Se um deles falhar, os seguintes não são executados, o deploy falha e o CLI tenta iniciar o PM2 novamente. A lista predefinida fica centralizada em `POST_DEPLOY_COMMANDS`, permitindo adicionar novas opções futuramente sem mudar esse fluxo.

## Arquivo `.jwignore`

Usa a mesma sintaxe do `.gitignore`. O arquivo inicial contém:

```gitignore
node_modules/
.jw
.jwdata/
.env
*.log
```

`.jw`, `.jwdata/` e `.git/` são sempre ignorados pelo scanner, mesmo se não estiverem listados. Ajuste o arquivo antes do commit para excluir builds, caches ou arquivos secretos adicionais.

## Commits, backups e deploys

O estado local fica em `.jwdata/state.json`. Não há staging separado: `jw commit` registra de uma vez todos os arquivos não ignorados. O conteúdo usado por `jw diff` é deduplicado por SHA-256 em `.jwdata/objects/`. Para commits antigos, o CLI mostra os hashes quando o conteúdo anterior não estiver disponível.

Antes de modificar o servidor, `jw push` cria um backup em:

```text
<remotePath>/<backup.folder>/backup_AAAAMMDD_HHmmss.tar.gz
```

O formato também pode ser `zip`. Via SSH, a compactação é tentada no servidor. Via FTP, ou quando o compactador remoto não está disponível, o conteúdo é baixado para uma pasta temporária, compactado localmente e reenviado. A pasta de backups nunca é incluída dentro do próprio backup.

Se o backup falhar, o deploy é abortado antes dos uploads. Se a conexão cair durante o envio, os commits permanecem pendentes e o CLI lista os arquivos que chegaram a ser enviados.

Cada deploy bem-sucedido é adicionado ao manifest configurado por `manifestFile`, contendo data, commits, backup, contagens de arquivos, protocolo e `deployedBy`. O nome vem de `identity.name`; o fallback é `JW_DEPLOY_USER` e depois o usuário do sistema.

## Restaurar um backup

O identificador pode ser o nome do arquivo, o caminho dentro de `BKP` ou o ID completo/prefixo único de um deploy:

```bash
jw restore backup_20260824_143000.zip
jw restore BKP/backup_20260824_143000.tar.gz
jw restore 1f42a3b0
```

Antes de alterar o servidor, o comando cria um backup de segurança. O arquivo solicitado é validado antes da limpeza, `BKP` é preservada e a extração ocorre diretamente via SSH quando possível. FTP ou ausência do extrator remoto usa download, extração local e reenvio.

## Rotação manual de backups

Backups nunca são apagados automaticamente. A remoção só ocorre quando `prune` é chamado explicitamente:

```bash
jw prune --older-than 90d --dry-run
jw prune --older-than 90d
```

As unidades aceitas são `h`, `d` e `w`. Somente arquivos no padrão `backup_AAAAMMDD_HHmmss.zip` ou `.tar.gz` são considerados; arquivos manuais e subpastas são ignorados.

## Diagnóstico

Por padrão, erros são exibidos sem stack trace:

```bash
jw push
```

Para investigar uma falha:

```bash
jw --verbose push
```
