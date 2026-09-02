# JW Deploy para VS Code

Uma interface visual e guiada para o JW CLI. A extensão mantém o fluxo conhecido do terminal, mas organiza as informações e ações dentro do VS Code.

## Source Control JW

Projetos com `.jw` aparecem automaticamente no painel nativo de Source Control do VS Code:

- arquivos adicionados, modificados e excluídos pelo snapshot JW;
- clique no arquivo para comparar o último commit JW com o conteúdo atual;
- campo de mensagem e botão de commit;
- botão de push com simulação e confirmação antes do deploy;
- atualização automática ao salvar, criar, excluir ou renomear arquivos.

Esse painel usa os commits do JW, independentemente do Git do projeto.

## O que aparece na barra lateral

- servidores selecionados e a pasta de destino própria de cada servidor;
- sistema operacional e processo PM2 de cada servidor;
- estado do backup, pasta configurada e formato `tar.gz`;
- quantidade de commits pendentes;
- fluxo numerado: alterações, comparação, commit, simulação e deploy;
- teste de conexão, histórico, restauração e limpeza de backups.

## Instalação

1. Instale o **JW CLI** pelo instalador oficial.
2. No VS Code, abra **Extensões**.
3. No menu de três pontos, escolha **Instalar do VSIX...**.
4. Selecione **jw-deploy.vsix**.
5. Abra a pasta do projeto e clique no foguete **JW Deploy** na barra lateral.

A extensão detecta automaticamente o CLI instalado em **%LOCALAPPDATA%\Programs\JW CLI**. Caso utilize outro local, informe o caminho em **Configurações > JW Deploy: Command Path**.

## Primeiro uso

Na barra lateral:

1. clique em **Configurar servidores** e informe também o sistema operacional;
2. conclua o assistente no terminal;
3. clique em **Inicializar projeto**;
4. marque um ou mais servidores, informe o caminho remoto de cada um e escolha se deseja criar pontos de backup;
5. siga o fluxo numerado e escolha o servidor de destino antes de cada deploy.

É possível marcar um ou vários servidores no init. Os commits pendentes são controlados por servidor, permitindo publicar em produção e homologação em momentos diferentes.

Os assistentes **jw config** e **jw init** são abertos no terminal porque precisam de seleção interativa. Os demais comandos usam notificações, formulários e o painel de saída **JW Deploy**.

## Segurança

- o deploy sempre mostra uma simulação antes da confirmação final;
- restauração e exclusão de backups exigem confirmação;
- senhas nunca são exibidas na barra lateral;
- as credenciais continuam no arquivo global do JW em **%APPDATA%\jw\config.json**.

## Desenvolvimento

~~~powershell
cd jw-vscode
npm install
npm test
npm run package
~~~

Pressione **F5** no VS Code para abrir uma janela de desenvolvimento da extensão.
