# Histórico de alterações

## 0.3.0

- integração no Source Control (SCM) com painel JW Deploy e botões de ação rápida;
- botão com dropdown "Commit & Push" no Source Control;
- árvore interativa com suporte a projetos não inicializados sem bloqueio de tela de boas-vindas;
- detecção inteligente da pasta raiz do projeto.

## 0.2.0

- integração com o painel nativo de Source Control do VS Code;
- lista visual de arquivos adicionados, modificados e excluídos pelo JW;
- comparação clicável com o snapshot do último commit JW;
- campo e botão para commit, além de botão para push/deploy;
- atualização automática da lista de alterações.

## 0.1.1

- exibição do backup configurado na árvore do projeto;
- indicação visual quando o backup está desativado;
- suporte ao novo fluxo do `jw init`, com backup opcional e formato `tar.gz`;
- pacote atualizado com o fluxo de reinício do PM2 após o push;
- correção do envio da lista de arquivos usada pelo backup seletivo via SSH.

## 0.1.0

- barra lateral JW Deploy;
- visão resumida do servidor, destino, PM2 e commits pendentes;
- configuração e inicialização interativas;
- status, diff, commit, histórico e teste de conexão;
- simulação obrigatória antes do deploy;
- restauração e limpeza de backups com confirmação;
- detecção automática do JW CLI instalado no Windows.
- seleção visual do servidor antes da simulação e do deploy;
- resumo de múltiplos servidores, sistemas operacionais e processos PM2;
- suporte ao histórico de deploy independente por servidor.
