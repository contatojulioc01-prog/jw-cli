### Prompt 2 — `jw init`, `.jw` e `.jwignore`

Implemente o comando `jw init`:

1. Se já existir `.jw` na pasta atual, avise que o projeto já está inicializado e pergunte (via `inquirer`) se quer sobrescrever.
2. Faça perguntas interativas pra montar a config remota: protocolo (`ssh`/`ftp`), host, porta (padrão 22 ssh / 21 ftp), usuário; se ssh, tipo de autenticação (chave privada — pedir caminho, padrão `~/.ssh/id_rsa` — ou senha); se ftp, senha; caminho remoto de publicação (`remotePath`); sistema operacional do servidor (`linux`/`windows` — importa pro backup); nome da pasta de backup (padrão `BKP`); formato do backup (`zip`/`tar.gz`, padrão `zip`); nome do manifest (padrão `jw-deploys.json`).
3. Grave tudo em `.jw` na raiz, JSON com 2 espaços de indentação, na estrutura do exemplo acima.
4. Crie `.jwignore` padrão (sintaxe `.gitignore`) já com: `node_modules/`, `.jw`, `.jwdata/`, `.env`, `*.log`.
5. Crie `.jwdata/state.json` com `{ "lastCommit": null, "commits": [] }`.
6. Teste a conexão remota (SSH ou FTP conforme configurado) só pra validar host/credenciais. Se falhar, avise claramente o motivo (timeout, autenticação, host não encontrado) mas NÃO impeça a criação dos arquivos locais.
7. Trate rodar `jw init` numa pasta vazia sem quebrar.

Ao final, mostre um resumo do que foi criado e sugira o próximo comando (`jw commit`
