
# Prompts para construir o "jw" — esteira de deploy via SSH/FTP

## Decisões de arquitetura assumidas

Pra detalhar os prompts sem te travar em perguntas, tomei algumas decisões técnicas. Ajusta o que quiser antes de usar:

**Stack:** Node.js — é o que você já domina, e permite empacotar o CLI facilmente (`bin` no `package.json` + `npm link`, ou compilar num executável standalone com `pkg` se precisar rodar em máquina sem Node instalado).

**Bibliotecas sugeridas:**

* `commander` — parsing de comandos/subcomandos (`jw init`, `jw commit`, etc.)
* `inquirer` — perguntas interativas no `jw init`
* `chalk` — saída colorida (status estilo git)
* `ssh2` — cliente SSH/SFTP (transfere arquivo E executa comando remoto, importante pro backup)
* `basic-ftp` — cliente FTP/FTPS
* `archiver` — geração de `.zip`/`.tar.gz` localmente
* `ignore` — parser de padrões estilo `.gitignore`, reaproveitado pro `.jwignore`
* `crypto` (nativo do Node) — hash SHA-256 dos arquivos pra detectar mudanças

**Sobre `.rar`:** não incluí como opção de backup. Gerar `.rar` programaticamente exige o binário proprietário do WinRAR — não existe biblioteca Node open-source pra *criar* rar, só pra extrair. A menos que você já tenha o WinRAR instalado no servidor e queira chamar o executável dele via SSH, o mais viável é `.zip` ou `.tar.gz`. Os prompts usam `.zip` como padrão, configurável no `.jw`.

**SSH vs FTP pro backup — o ponto mais delicado:** via SSH dá pra rodar um comando remoto (zip/tar do lado do servidor — rápido, sem tráfego extra). Via FTP não existe "executar comando", o protocolo só transfere arquivo. Pra servidores só-FTP, o backup só é possível baixando a pasta atual, compactando localmente e subindo o `.zip` pra `BKP/`. É mais lento, mas é o único jeito. Os prompts já preveem essa ramificação.

**Arquivos de configuração:**

* `.jw` (arquivo único, na raiz do projeto) — config do remoto: protocolo, host, credenciais, caminho remoto, config de backup
* `.jwignore` (arquivo, na raiz) — mesma sintaxe do `.gitignore`
* `.jwdata/` (pasta oculta local, criada pelo `jw init`) — estado interno: snapshot de hashes do último commit, histórico de commits. Separei do `.jw` porque você pediu ele como arquivo único de config, então o estado interno fica num lugar próprio pra não misturar as duas coisas.

Exemplo de `.jw`:

json

```json
{
  "remote": {
    "protocol": "ssh",
    "host": "192.168.x.x",
    "port": 22,
    "user": "deploy",
    "auth": { "type": "key", "keyPath": "~/.ssh/id_rsa" },
    "remotePath": "/var/www/minha-app",
    "os": "linux"
  },
  "backup": { "folder": "BKP", "format": "zip" },
  "manifestFile": "jw-deploys.json"
}
```
