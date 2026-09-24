# Guia completo de instalação e uso do JW CLI

O JW CLI publica projetos em servidores por SSH/SFTP ou FTP. Ele identifica alterações locais, cria um backup antes de cada publicação, envia somente o necessário e mantém um histórico remoto dos deploys.

## 1. Como funciona

```text
projeto local -> status/diff -> commit local -> backup remoto -> push -> manifest remoto
```

- `status` e `diff` mostram o que mudou.
- `commit` cria um snapshot local; não existe uma etapa separada de `add`.
- `push` cria primeiro um backup e depois publica os commits pendentes.
- O primeiro `push` para cada servidor envia o snapshot completo; os seguintes naquele servidor são incrementais.
- `restore` volta o servidor para um backup, criando antes outro backup de segurança.
- `prune` remove backups antigos somente quando solicitado.

O JW CLI não substitui o Git. Seus commits controlam o que será publicado e ficam na pasta local `.jwdata`.

## 2. Requisitos

Na máquina cliente, use o instalador offline para Windows 11 x64 ou instale Node.js 20 ou mais recente. Também é necessário acesso ao servidor por SSH/SFTP ou FTP.

No servidor, o usuário remoto deve conseguir listar, criar, alterar e remover itens no caminho publicado. Para compactação rápida via SSH, instale `zip`/`unzip` ou `tar` no Linux; no Windows, disponibilize PowerShell ou `tar.exe`.

Sem um compactador remoto, o CLI baixa, compacta ou extrai e reenvia os dados quando possível. Em FTP esse modo local é sempre usado e pode consumir bastante tráfego.

## 3. Instalar o cliente

### Opção A — instalador offline no Windows 11 x64

1. Execute `dist\installers\JW-CLI-Setup-Windows11-x64.exe`.
2. Conclua a instalação com seu usuário normal; o Node.js já está incluído.
3. Abra um **novo** PowerShell ou Prompt de Comando para atualizar o `PATH`.
4. Valide:

   ```powershell
   jw --version
   jw --help
   ```

O diretório padrão é `%LOCALAPPDATA%\Programs\JW CLI`. Para remover, abra **Configurações > Aplicativos > Aplicativos instalados > JW CLI**.

> Os executáveis gerados localmente não são assinados. Valide a origem e o hash antes de ignorar um alerta do SmartScreen.

### Opção B — instalar pelo código-fonte

```powershell
cd D:\garotodeprograma\CLI-JW\jw-cli
npm ci
npm link
jw --version
jw --help
```

`npm ci` instala as versões do `package-lock.json`; `npm link` registra `jw` como comando. Sem o link global, use `node bin\jw.js --help` dentro de `jw-cli`.

## 4. Preparar o servidor

### Windows Server 2019

1. No servidor, execute `dist\installers\JW-Server-Setup-2019-x64.exe` como um usuário que possa elevar privilégios.
2. Informe o usuário de deploy (padrão `jwdeploy`), a pasta da aplicação (padrão `C:\inetpub\wwwroot\app`), a porta SSH (padrão `22`) e, opcionalmente, uma chave pública `.pub`.
3. Autorize a elevação administrativa.
4. Consulte o resumo em `C:\ProgramData\JW Server\connection.json`.

O provisionador instala e inicia o OpenSSH Server, abre a porta no Firewall, cria o usuário quando necessário, cria a aplicação e `BKP` e concede permissão de modificação. Ele é idempotente e não possui desinstalação automática para não apagar contas, chaves ou aplicações por acidente.

O servidor precisa acessar o Windows Update ou uma origem corporativa de Features on Demand para instalar `OpenSSH.Server`.

### Outro servidor SSH/SFTP

Prepare um usuário e uma pasta de publicação. Confirme que a conta consegue autenticar, ler, gravar e excluir no diretório e criar a pasta de backup. Disponibilize `zip`, `unzip` ou `tar` para backup e restauração remotos.

### Servidor FTP

Crie uma conta com leitura, gravação, criação e exclusão na pasta da aplicação. O CLI usa FTP comum, sem pressupor criptografia do canal; prefira SSH/SFTP para conteúdo sensível.

## 5. Inicializar um projeto

Abra o terminal **na raiz do projeto que será publicado**:

```powershell
cd C:\caminho\do\meu-projeto
jw config
jw init
```

Na primeira utilização, `jw config` cadastra um servidor global com nome, protocolo, host, porta, usuário, sistema operacional e autenticação. Os servidores são mantidos em `%APPDATA%\jw\config.json`, e o comando pode ser executado novamente para adicionar outro ou editar um existente.

O `jw init` mostra uma lista para marcar um ou mais servidores cadastrados. Depois, solicita um caminho remoto para cada servidor marcado e continua com pasta local de publicação, nome da pasta de destino, pasta e formato do backup, nome do manifest e responsável pelo deploy. No final, permite responder S/N para executar `npm i` após o deploy e informar um comando específico. Para cada servidor SSH selecionado, também mostra `pm2 list`: um processo existente pode ser escolhido ou um novo pode ser configurado sem ser iniciado durante o init. Arquivos `ecosystem.config.js`, `ecosystem.config.cjs` e aplicações .NET identificadas pelo `.runtimeconfig.json` são sugeridos automaticamente.

Ele cria:

| Item | Para que serve |
| --- | --- |
| `.jw` | Guarda a referência do servidor, destino e opções de deploy e backup. |
| `.jwignore` | Define arquivos que não serão rastreados. |
| `.jwdata/state.json` | Guarda commits, snapshots e estado dos pushes. |
| `.jwdata/objects/` | Guarda conteúdos deduplicados por SHA-256 após commits. |

Depois, a conexão é testada. Se o teste falhar, os arquivos locais são mantidos para correção. Um novo `jw init` pergunta antes de sobrescrever a configuração.

### Segurança

Senhas ficam em texto simples no arquivo global `%APPDATA%\jw\config.json`, dentro do perfil do usuário do Windows. Proteja esse arquivo e não o compartilhe. Projetos novos não copiam credenciais para `.jw`; o arquivo guarda apenas os nomes dos servidores escolhidos. `.jw`, `.jwdata/` e `.git/` são sempre ignorados pelo scanner do JW, mas devem também estar no `.gitignore`.

O `.jwignore` inicial contém:

```gitignore
node_modules/
.jw
.jwdata/
.env
*.log
```

Revise-o antes do primeiro commit. A sintaxe é a mesma do `.gitignore`.

## 6. Primeiro deploy

```powershell
jw status
jw diff
jw commit -m 'Primeira publicação'
jw push --dry-run
jw config test-connection
jw push
jw log
```

O `push` pergunta qual servidor receberá o deploy. No primeiro push de cada servidor, todos os arquivos do último snapshot são enviados. Quando há um novo PM2 pendente do init, não existe parada inicial: depois que os arquivos e comandos pós-deploy terminarem, o JW executa `pm2 start` dentro da pasta publicada e salva o ID daquele servidor no `.jw`. Nos pushes seguintes para o mesmo destino, esse processo é parado antes do backup e iniciado novamente depois do deploy. O histórico de commits enviados é independente para cada servidor.

Em aplicações .NET publicadas no Linux, a DLL não é executada como JavaScript. O JW identifica a DLL principal pelo arquivo `.runtimeconfig.json` e monta `pm2 start dotnet --name NomeDaAplicacao -- NomeDaAplicacao.dll`. Se uma configuração antiga contiver somente o nome da DLL, ela é corrigida automaticamente no próximo push.

## 7. Atualizações seguintes

```powershell
jw status
jw diff
jw commit -m 'Corrige formulário de contato'
jw push --dry-run
jw push
```

Vários commits podem ficar pendentes. Um `push` reúne todos e compara o último snapshot enviado com o snapshot pendente mais recente.

Se o backup falhar, nada é enviado. Se a conexão cair durante o envio, os commits continuam pendentes e o erro lista os arquivos já enviados ou removidos.

## 8. Todas as funções públicas

### `jw init`

Inicializa ou reconfigura o projeto, cria os arquivos locais e testa a conexão.

### `jw status`

Compara os arquivos atuais com o último commit. `A` significa adicionado, `M` modificado e `D` removido. Não altera nada nem acessa o servidor.

### `jw diff`

Exibe diferenças de conteúdo. Binários são apenas sinalizados; textos maiores que 512 KiB são omitidos; diferenças muito extensas são truncadas.

### `jw commit [-m <mensagem>]`

Registra todos os arquivos não ignorados em um snapshot local:

```powershell
jw commit
```

A mensagem é opcional; sem `-m`, o commit recebe `Commit sem mensagem`. Sem alterações, nenhum commit é criado. Nada é enviado ao servidor.

### `jw log`

Lista commits do mais recente ao mais antigo com ID curto, data, estado (`pendente` ou `enviado`), quantidade de arquivos e mensagem.

### `jw push` / `jw deploy`

`deploy` é alias de `push`. Primeiro solicita o servidor de destino. Depois identifica os commits pendentes naquele servidor, valida arquivos locais, para o processo PM2 correspondente, cria o backup, envia arquivos novos ou alterados, remove os excluídos, executa os comandos pós-deploy, atualiza o manifest e inicia novamente o PM2 daquele servidor. Em caso de falha depois da parada, tenta iniciar o processo antes de desconectar.

Em terminais interativos, `jw commit` mostra uma barra durante o cálculo dos arquivos e `jw push` mostra uma barra durante uploads e remoções. Cada barra informa percentual e quantidade concluída; saídas redirecionadas e ambientes de CI não recebem as atualizações visuais.

### `jw push --dry-run`

Mostra backup previsto, uploads e remoções. Não conecta nem altera o estado local ou remoto. Use antes de cada deploy.

### `jw config`

Cadastra ou edita servidores globais de forma interativa. Se já houver servidores, o assistente permite adicionar outro ou escolher qual deseja editar. As credenciais são salvas em `%APPDATA%\jw\config.json`.

### `jw config list`

Lista todos os servidores globais. Senhas aparecem como `********`.

### `jw config project`

Mostra a configuração resolvida do projeto atual, combinando a referência salva em `.jw` com o servidor global. Senhas aparecem como `********`.

### `jw config set <chave> <valor>`

Altera uma chave por caminho com pontos:

```powershell
jw config set remoteByServer.produção.remotePath C:\inetpub\wwwroot\app
jw config set deployPath '["api/publish","web/publish"]'
jw config set backup.folder BKP
jw config set backup.format tar.gz
jw config set manifestFile jw-deploys.json
jw config set identity.name maria
```

JSON válido vira número, booleano, objeto ou texto JSON; os demais valores permanecem texto. Host, porta, usuário e autenticação não podem ser alterados por `config set`; execute `jw config` para editar o servidor global sem registrar a senha no histórico do terminal.

### `jw config test-connection`

Resolve o servidor escolhido em `.jw`, conecta e lista o caminho remoto. Use depois do `init`, de editar um servidor global ou de mudar o caminho remoto.

### `jw restore <backup>`

Restaura por nome, caminho dentro de `BKP`, ID completo de deploy ou prefixo único:

```powershell
jw restore backup_20260824_143000.zip
jw restore BKP/backup_20260824_143000.tar.gz
jw restore 1f42a3b0
```

O backup deve estar dentro da pasta configurada. Antes de limpar a aplicação, o comando cria outro backup de segurança e preserva `BKP`. A restauração não altera arquivos ou commits locais.

### `jw prune --older-than <duração>`

Remove backups antigos gerados pelo JW:

```powershell
jw prune --older-than 24h --dry-run
jw prune --older-than 90d --dry-run
jw prune --older-than 12w --dry-run
jw prune --older-than 90d
```

Aceita `h`, `d` e `w`. Sempre execute primeiro com `--dry-run`. Só nomes no padrão `backup_AAAAMMDD_HHmmss.zip` ou `.tar.gz` são considerados; arquivos manuais e subpastas não são apagados. Não existe limpeza automática.

### Opções gerais

```powershell
jw --help
jw <comando> --help
jw --version
jw --verbose push
```

- `--help`: mostra a ajuda geral ou específica.
- `--version`: mostra a versão instalada.
- `--verbose`: mostra stack trace completo quando ocorre erro.

## 9. Campos do `.jw`

| Caminho | Finalidade | Exemplo |
| --- | --- | --- |
| `servers` | Servidores marcados no `jw init`. | `["produção", "homologação"]` |
| `deployPath` | Pastas locais incluídas no deploy. | `["api/publish", "web/publish"]` |
| `deployFolder` | Pasta de destino acrescentada ao caminho remoto. | `api-prod` |
| `remoteByServer.<nome>.remotePath` | Raiz da aplicação em cada servidor selecionado. | `{"produção":{"remotePath":"/var/www/app"}}` |
| `remote.os` | Sistema remoto. | `linux` ou `windows` |
| `pm2ByServer` | Processo existente ou comando pendente de cada servidor SSH. | `{"produção":{"process":0}}` |
| `postDeployCommands` | Comandos SSH executados em ordem na pasta de destino. | `["npm i", "npm run build"]` |
| `backup.folder` | Pasta preservada de backups. | `BKP` |
| `backup.format` | Formato do arquivo. | `zip` ou `tar.gz` |
| `manifestFile` | Histórico remoto de deploys. | `jw-deploys.json` |
| `identity.name` | Responsável registrado no deploy. | `Maria` |

O arquivo é JSON e, portanto, usa aspas duplas em chaves e textos. As propriedades `protocol`, `host`, `port`, `user`, `os` e `auth` ficam em cada item de `servers` no arquivo global `%APPDATA%\jw\config.json`. FTP normalmente usa porta `21`; SSH normalmente usa porta `22`.

## 10. Diagnóstico

### `jw` não é reconhecido

- Reabra o terminal após instalar.
- Execute `Get-Command jw` no PowerShell.
- Na instalação por fonte, rode `npm link` dentro de `jw-cli`.
- Como alternativa, rode `node bin\jw.js --help`.

### Projeto não inicializado

Entre na raiz correta e execute `jw init`. O CLI procura `.jw` no diretório atual, não nas pastas superiores.

### Falha de conexão

1. Rode `jw config list` para conferir o servidor e `jw config project` para conferir o servidor selecionado, o caminho e o sistema.
2. Rode `jw config test-connection`.
3. Confira Firewall, serviço SSH/FTP e permissões no servidor.
4. Use `jw --verbose config test-connection` para detalhes.

### Chave privada não funciona

Execute `jw config`, edite o servidor e confirme que a autenticação é por chave. Aponte `keyPath` para a chave privada — não `.pub` — e instale a chave pública correspondente em `authorized_keys`.

### Arquivo não aparece em `status`

Revise `.jwignore`. `.jw`, `.jwdata/` e `.git/` nunca são rastreados.

### Backup ou restauração está lento

Em FTP ou sem compactador remoto, os dados precisam passar pela máquina cliente.

## 11. Rotina recomendada

```powershell
jw status
jw diff
jw commit -m 'Descrição objetiva da alteração'
jw push --dry-run
jw push
jw log
```

Periodicamente, revise os backups sem apagar:

```powershell
jw prune --older-than 90d --dry-run
```

Só depois de conferir, repita sem `--dry-run`.

## 12. Gerar os instaladores

Para mantenedores, com Node.js, npm, `tar.exe` e o compilador C# do Windows:

```powershell
cd jw-cli
npm ci
cd ..
powershell -ExecutionPolicy Bypass -File installers\windows\build-installers.ps1
```

Os EXEs são gravados em `dist\installers`. O cliente inclui Node.js e dependências; o provisionador do servidor requer elevação. Para distribuição corporativa, assine-os com certificado de code signing e publique os hashes SHA-256.
