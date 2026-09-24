# jw CLI

Consulte o [Guia completo de instalação e uso](../docs/GUIA_COMPLETO.md).

`jw` é um CLI de deploy incremental via SSH/SFTP ou FTP. Ele rastreia arquivos localmente, cria um backup do servidor antes de cada envio e mantém um manifest remoto dos deploys.

## Requisitos e instalação

- Node.js 20 ou mais recente
- Acesso SSH ou FTP ao servidor
- Para backup remoto rápido via SSH: `tar` no Linux ou `tar.exe` no Windows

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
jw config
jw init
jw status
jw commit
jw push --dry-run
jw push
```

O `jw config` cadastra ou edita servidores globais em `%APPDATA%\jw\config.json`, incluindo o sistema operacional de cada servidor. É possível manter vários servidores nesse arquivo. O `jw init` mostra uma lista para marcar um ou mais servidores, solicita um caminho remoto próprio para cada servidor marcado e pergunta se deve criar um ponto de backup antes dos pushes. Quando habilitado, também solicita a pasta de backup. Para cada servidor SSH, ele mostra `pm2 list` e permite selecionar um processo existente ou configurar um novo. A opção de novo processo salva os argumentos de `pm2 start` no `.jw`, mas não inicia o PM2 durante o init. Quando a pasta publicada contém `ecosystem.config.js`, `ecosystem.config.cjs` ou uma aplicação .NET com `.runtimeconfig.json`, o comando correto é sugerido automaticamente.

## Comandos

| Comando | Descrição |
| --- | --- |
| `jw init` | Cria `.jw`, `.jwignore` e `.jwdata/state.json`. |
| `jw status` | Mostra arquivos adicionados, modificados e removidos desde o último commit. |
| `jw diff` | Mostra as diferenças de conteúdo antes do próximo commit. |
| `jw commit [-m "mensagem"]` | Registra todas as alterações locais em um snapshot. Sem `-m`, usa `Commit sem mensagem`. |
| `jw log` | Lista commits do mais recente ao mais antigo e indica se já foram enviados. |
| `jw push` | Cria backup, envia commits pendentes, atualiza o manifest e o estado local. |
| `jw deploy` | Alias de `jw push`. |
| `jw push --dry-run` | Exibe backup, uploads e remoções planejados sem conectar ao servidor. |
| `jw restore <backup>` | Restaura pelo nome/caminho do backup ou ID do deploy. |
| `jw prune --older-than 90d` | Remove backups com mais de 90 dias, somente sob chamada explícita. |
| `jw prune --older-than 90d --dry-run` | Lista backups antigos sem remover. |
| `jw config` | Cadastra ou edita servidores globais. |
| `jw config list` | Lista os servidores globais e mascara senhas. |
| `jw config project` | Exibe a configuração resolvida do projeto e mascara senhas. |
| `jw config set deployFolder api-prod` | Altera uma chave específica do projeto. |
| `jw config test-connection` | Conecta e lista o conteúdo do caminho remoto. |
| `jw --verbose <comando>` | Exibe stack trace completo caso ocorra um erro. |

Em terminais interativos, `jw commit` exibe o progresso do cálculo dos arquivos e `jw push` exibe o progresso dos uploads e remoções. As barras mostram percentual e quantidade concluída, permanecendo silenciosas quando a saída é redirecionada ou executada em CI.

Valores de `config set` que sejam JSON são convertidos para o tipo correspondente:

```bash
jw config set deployPath '["api/publish","web/publish"]'
jw config set deployFolder api-prod
jw config set remoteByServer.produção.remotePath /var/www/minha-app
jw config set pm2ByServer.produção.process minha-api
jw config set postDeployCommands '["npm i","npm run build"]'
jw config set backup.enabled false
```

Textos comuns, como caminhos, podem ser informados sem aspas JSON. Host, porta, usuário e autenticação são alterados pelo assistente `jw config`, não por `config set`.

O `jw init` também solicita o nome do responsável. Em projetos existentes, defina-o com `jw config set identity.name seu-nome`.

## Arquivo `.jw`

O projeto salva somente os nomes dos servidores selecionados. As credenciais continuam no arquivo global.

O campo `pm2.process` armazena o nome do processo PM2, nunca o seu ID.
Para converter projetos antigos que ainda usam IDs numéricos, execute `jw config migrate-pm2` na raiz do projeto.

Exemplo de configuração de projeto:

```json
{
  "servers": [
    "produção",
    "homologação"
  ],
  "deployPath": [
    "backend/Controles.API/publish"
  ],
  "deployFolder": "api-prod",
  "remoteByServer": {
    "produção": {
      "remotePath": "/var/www/minha-app"
    },
    "homologação": {
      "remotePath": "/var/www/minha-app-hml"
    }
  },
  "backup": {
    "enabled": true,
    "folder": "BKP",
    "format": "tar.gz"
  },
  "pm2ByServer": {
    "produção": {
      "process": "minha-api"
    },
    "homologação": {
      "startArguments": "dotnet --name Controles.API -- Controles.API.dll"
    }
  },
  "postDeployCommands": [
    "npm i",
    "npm run build"
  ],
  "manifestFile": "jw-deploys.json"
}
```

As credenciais ficam fora do projeto, em `%APPDATA%\jw\config.json`:

```json
{
  "version": 1,
  "servers": [
    {
      "name": "produção",
      "protocol": "ssh",
      "host": "192.168.1.50",
      "port": 22,
      "user": "deploy",
      "os": "linux",
      "auth": {
        "type": "password",
        "password": "minha-senha"
      }
    }
  ]
}
```

O mesmo arquivo pode conter vários servidores SSH ou FTP. Proteja suas permissões e não compartilhe seu conteúdo. O comando `jw config list` e a exibição do projeto usam `********` no lugar da senha.

`deployPath` aceita uma ou mais pastas relativas à raiz do projeto. Somente os arquivos dentro delas entram em `status`, `diff`, `commit` e `push`. O prefixo local é removido e o conteúdo é enviado para `<remoteByServer[servidor].remotePath>/<deployFolder>`. Por exemplo, `backend/Controles.API/publish/api.dll`, com `deployFolder` igual a `api-prod`, vira `/var/www/minha-app/api-prod/api.dll`. Se duas pastas produzirem o mesmo caminho remoto, o deploy é interrompido antes da conexão. Projetos antigos sem `deployFolder` continuam enviando diretamente para `remotePath`.

O `jw push` pergunta qual dos servidores selecionados receberá o deploy. Os commits enviados e o último snapshot são controlados separadamente por servidor, portanto produção e homologação podem ser atualizados em momentos diferentes.

Quando o init configura um novo PM2, o primeiro `jw push` daquele servidor não executa `pm2 stop`: ele conclui o deploy e só então executa `pm2 start` dentro da pasta publicada. O ID criado substitui a configuração pendente daquele servidor em `pm2ByServer`. A partir do push seguinte, o JW executa `pm2 stop <processo>` antes do backup e `pm2 start <processo>` após concluir o deploy.

No Linux, uma DLL executável é iniciada pelo runtime .NET. Por exemplo, `Controles.API.dll` é convertido em `pm2 start dotnet --name Controles.API -- Controles.API.dll`. O JW identifica a DLL principal pelo arquivo `Controles.API.runtimeconfig.json`; DLLs de dependências não são sugeridas como aplicação.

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

Quando o ponto de backup está habilitado, antes de modificar o servidor o `jw push` cria um arquivo em:

```text
<remotePath>/<backup.folder>/backup_AAAAMMDD_HHmmss.tar.gz
```

O único formato gerado é `tar.gz`, e somente o conteúdo remoto correspondente aos `deployPath` entra no arquivo. Via SSH, a compactação é tentada no servidor. Via FTP, ou quando o compactador remoto não está disponível, esses arquivos são baixados para uma pasta temporária, compactados localmente e reenviados.

Se o backup estiver habilitado e falhar, o deploy é abortado antes dos uploads. Se a conexão cair durante o envio, os commits permanecem pendentes e o CLI lista os arquivos que chegaram a ser enviados.

Cada deploy bem-sucedido é adicionado ao manifest configurado por `manifestFile`, contendo data, commits, backup, contagens de arquivos, protocolo e `deployedBy`. O nome vem de `identity.name`; o fallback é `JW_DEPLOY_USER` e depois o usuário do sistema.

## Restaurar um backup

O identificador pode ser o nome do arquivo, o caminho dentro de `BKP` ou o ID completo/prefixo único de um deploy:

```bash
jw restore backup_20260824_143000.tar.gz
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

As unidades aceitas são `h`, `d` e `w`. Backups novos usam o padrão `backup_AAAAMMDD_HHmmss.tar.gz`; arquivos ZIP antigos continuam reconhecidos para restauração e limpeza. Arquivos manuais e subpastas são ignorados.

## Diagnóstico

Por padrão, erros são exibidos sem stack trace:

```bash
jw push
```

Para investigar uma falha:

```bash
jw --verbose push
```
