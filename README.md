# JW Deploy CLI & Suite

Sistema completo e profissional de **deploy incremental rápido, seguro e auditável** para ambientes remotos (Linux e Windows) via **SSH/SFTP** e **FTP**, com gerenciamento nativo de **PM2**, backups automáticos, validação prévia (*dry-run*), auditoria centralizada (*deploy-manifest*), painel TUI interativo no terminal e extensão oficial para **VS Code**.

---

## 🚀 Principais Funcionalidades

- **Deploy Incremental e Rápido**: Rastreia arquivos modificados localmente (`A`/`M`/`D`) através de snapshots de hash SHA-256 (`.jwdata/`), enviando apenas o que realmente mudou.
- **Painel Interativo via Teclado (`jw`)**: TUI interativa rápida e intuitiva navegável por setas `↑`/`↓` e `Enter` para acionar qualquer comando ou operação.
- **Backups Automáticos e Rollback Instantâneo**: Criação de pontos de segurança compactados (`tar.gz`) no servidor antes do envio; reverta versões com um comando (`jw rollback`).
- **Gerenciamento Remoto de PM2**: Inspeção de CPU, memória e status (`jw pm2 status`), visualização de logs remotos (`jw pm2 logs`) e reinicialização sob demanda (`jw pm2 restart`).
- **Detecção Inteligente de Aplicações**: Identificação automática de arquivos de inicialização Node.js (`server.js`, `index.js`, subpastas como `dist/server.js`), `ecosystem.config.js` e binários `.dll` de ASP.NET Core (`dotnet run`).
- **Portas & Regras de Firewall (`jw port`)**: Varredura de portas livres no servidor remoto e abertura automática de regras de entrada no firewall (Linux `ufw`/`iptables` e Windows Defender Firewall).
- **Controle de Concorrência & Trava Remota**: Mecanismo de bloqueio distribuído (`.jwdeploy.lock`) com TTL/lease para impedir que múltiplos desenvolvedores façam deploy simultâneo na mesma pasta.
- **Extensão Oficial para VS Code (`jw-vscode`)**: Painel visual integrado no editor com árvore de status SCM, gráfico de histórico de deploys, visualizador de diffs e botões de ação com feedback de carregamento.
- **Instaladores Offline para Windows**: Executáveis prontos para cliente Windows (`JW-CLI-Setup-Windows11-x64.exe`) e provisionador de servidor Windows Server (`JW-Server-Setup-2019-x64.exe`).

---

## 📦 Estrutura do Repositório (Monorepo)

```text
├── jw-cli/               # CLI principal em Node.js (comandos, testes e binário jw)
├── jw-vscode/            # Extensão oficial do VS Code (painéis Webview, SCM, Graph)
├── installers/           # Scripts de empacotamento e instaladores offline para Windows
├── dist/                 # Artefatos compilados (.vsix e .exe prontos para distribuição)
└── docs/                 # Documentação detalhada e guias passo a passo
```

---

## 🛠️ Instalação e Requisitos

### Requisitos
- **Node.js**: v20.x ou superior.
- **Servidor Remoto**: Acesso SSH (recomendado) ou FTP com permissões de leitura e gravação no diretório de destino.

### Instalação Global do CLI via NPM
```bash
cd jw-cli
npm install
npm link
```

### Instalação via Instalador Windows (.exe)
Basta executar o instalador offline localizado em:
`dist/installers/JW-CLI-Setup-Windows11-x64.exe`

Ele instalará a CLI e o ambiente de execução Node.js portátil no perfil do usuário e registrará o comando global `jw` no PATH.

---

## ⚡ Guia de Uso Rápido

### 1. Painel Interativo (Recomendado)
Apenas digite:
```bash
jw
```
Você verá o menu com atalhos de deploy, criação de commit, recommit, PM2, portas livres e firewall.

### 2. Configurar Servidores Globais
Cadastre seus servidores com credenciais protegidas e mascaradas:
```bash
jw config
```
*As credenciais ficam salvas de forma segura no perfil do usuário (`%APPDATA%\jw\config.json`).*

### 3. Inicializar o Projeto Local
No diretório do seu projeto:
```bash
jw init
```
O assistente detectará a tecnologia (Node, ASP.NET Core, etc.), configurará o caminho remoto, o processo PM2 e as opções de backup, gerando o arquivo `.jw`.

### 4. Ciclo de Trabalho (Commit & Deploy)
```bash
# Verificar alterações pendentes
jw status
jw diff

# Registrar snapshot local com mensagem
jw commit -m "feat: nova funcionalidade"

# Se o diretório estiver limpo ou precisar regravar tudo (recommit)
jw commit -r

# Simular o deploy sem tocar no servidor (Dry-Run)
jw push --dry-run

# Executar o deploy no servidor
jw push --server producao

# Ou usar os atalhos diretos que realizam commit + push em um passo:
jw prod "subindo hotfix"
jw dev "testando em desenvolvimento"
jw hml "versão de homologação"
```

### 5. Operações de Infraestrutura & Diagnóstico
```bash
# Inspecionar portas TCP livres no servidor remoto
jw port --server producao

# Liberar porta no firewall remoto (TCP)
jw port --server producao --open 5005

# Inspecionar processos PM2 e consumo de memória/CPU
jw pm2 status --server producao

# Visualizar as últimas 100 linhas de logs do processo
jw pm2 logs --server producao --lines 100

# Reiniciar o processo da aplicação
jw pm2 restart --server producao

# Reverter imediatamente para o backup anterior em caso de emergência
jw rollback --server producao

# Liberar trava remota presa após interrupções de conexão
jw unlock --server producao
```

---

## 🧩 Extensão para VS Code

A extensão integra toda a experiência do JW Deploy diretamente no seu editor:
- **Painel SCM Integrado**: Visualização em tempo real de arquivos adicionados, modificados e removidos.
- **Janela de Logs & PM2**: Console interativo para acompanhar reinícios e logs.
- **Instalação do VSIX**:
  1. No VS Code, acerte `Ctrl + Shift + P` -> `Extensions: Install from VSIX...`
  2. Selecione o arquivo em `dist/extensions/jw-deploy.vsix`.

---

## 🧪 Testes Automatizados

O projeto conta com mais de 80 testes unitários e de integração utilizando o runner nativo do Node.js:
```bash
cd jw-cli
npm test
```

---

## 📄 Licença

Distribuído sob licença proprietária/MIT. Desenvolvido para máxima agilidade e confiabilidade em deploys empresariais.

