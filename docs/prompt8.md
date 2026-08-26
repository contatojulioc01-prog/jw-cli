
Prompt 8 — Comandos auxiliares e tratamento de erros

Finalize o CLI:

jw log — histórico de commits de .jwdata/state.json, do mais recente pro mais antigo: ID curto, data, mensagem, se já foi enviado (pushed), quantidade de arquivos alterados.
jw config (sem argumentos) — mostra o .jw formatado, ocultando a senha (auth.type === 'password' → ********).
jw config set <caminho.da.chave> <valor></valor> — edita um valor específico do .jw sem precisar rodar jw init de novo (ex: jw config set remote.host 192.168.1.50).
Tratamento global de erro (wrapper central em bin/jw.js): mensagem amigável via chalk em vez de stack trace cru, a menos que --verbose seja passado.
Flag --dry-run no jw push: roda todo o fluxo (diff, simulação de backup, simulação de upload) sem conectar ou enviar nada de verdade — só mostra o que seria feito.
README.md documentando todos os comandos, o formato do .jw e do .jwignore, e um passo a passo do zero (jw init → jw commit → jw push).
