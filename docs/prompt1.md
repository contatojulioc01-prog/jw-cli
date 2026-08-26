
### Prompt 1 — Estrutura base do projeto e CLI

Crie a estrutura inicial de um projeto Node.js para um CLI chamado `jw`, similar ao `git` mas voltado para deploy via SSH/FTP. Requisitos:

* `package.json` com campo `bin` apontando `jw` para `./bin/jw.js`, para que após `npm link` o comando `jw` fique disponível globalmente no terminal.
* Use `commander` para estruturar subcomandos. Por enquanto crie os subcomandos vazios (só com mensagem "não implementado ainda"): `init`, `commit`, `push`, `status`, `log`, `config`.
* Estrutura de pastas:

```
jw-cli/
  bin/jw.js          (entry point, parse dos argumentos)
  src/commands/       (um arquivo por comando: init.js, commit.js, push.js, status.js, log.js, config.js)
  src/lib/            (módulos reutilizáveis, usados a partir do prompt 3)
  package.json
```

* Adicione `chalk` para logs coloridos (verde = sucesso, vermelho = erro, amarelo = aviso) num helper `src/lib/logger.js` com `logSuccess`, `logError`, `logWarn`, `logInfo`.
* Instale: `commander`, `chalk`, `inquirer`, `ssh2`, `basic-ftp`, `archiver`, `ignore`.
* Teste rodando `node bin/jw.js --help` e mostre a saída esperada, com todos os subcomandos listados e uma descrição curta cada.
