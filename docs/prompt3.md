### Prompt 3 — Tracking local: `jw commit` e `jw status`

Implemente o rastreamento local de mudanças (parecido com `git add` + `git commit`, sem staging separado — o commit já pega tudo que mudou):

1. `src/lib/scanner.js` com `scanProject(rootPath)`: lê recursivamente os arquivos a partir de `rootPath`, usa `ignore` carregando o `.jwignore` (e sempre ignora `.jwdata/`, `.git/`, `.jw` mesmo que não estejam listados), calcula SHA-256 de cada arquivo e retorna `{ 'caminho/relativo': 'hash', ... }`.
2. `src/lib/diff.js` com `computeDiff(oldSnapshot, newSnapshot)`, retornando `{ added: [...], modified: [...], deleted: [...] }` (comparando por hash).
3. `jw status`: roda `scanProject`, compara com o snapshot do último commit em `.jwdata/state.json`, mostra adicionados (verde), modificados (amarelo), removidos (vermelho) — estilo `git status`. Se nada mudou, mostra "nada para commitar, diretório limpo".
4. `jw commit -m "mensagem"`: exige `-m`; se faltar, erro claro. Roda o mesmo diff; se não houver mudanças, avisa e não cria commit vazio. Se houver, cria `{ id: uuid(), date, message, changes: {added, modified, deleted}, snapshot: newSnapshot, pushed: false }`, adiciona a `commits[]` em `.jwdata/state.json` e atualiza `lastCommit`. Mostra um resumo (quantos arquivos por tipo) e o ID curto do commit.

Trate rodar `jw commit`/`jw status` numa pasta sem `.jw` (avisar pra rodar `jw init` primeiro
