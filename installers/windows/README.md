# Instaladores Windows do JW

## Gerar os executáveis

Em um PowerShell no diretório do repositório:

```powershell
cd jw-cli
npm ci
cd ..
powershell -ExecutionPolicy Bypass -File installers\windows\build-installers.ps1
```

Os artefatos são gravados em `dist\installers`:

- `JW-CLI-Setup-Windows11-x64.exe`: instalador offline por usuário, com Node.js e dependências incluídos.
- `JW-Server-Setup-2019-x64.exe`: provisionador interativo do Windows Server 2019; requer elevação administrativa.

O instalador cliente registra uma entrada de desinstalação no perfil do usuário. O provisionador do servidor é idempotente e não oferece desinstalação automática, para não remover usuário, chaves ou conteúdo publicado inadvertidamente.

A pasta de backup não é criada pelo provisionador do servidor. Ela é opcional e configurada por projeto durante o `jw init`; quando habilitada, o CLI cria a pasta escolhida no primeiro backup.

## Dependências do servidor

O Server 2019 precisa conseguir instalar o recurso opcional `OpenSSH.Server` pelo Windows Update ou por uma origem de Features on Demand configurada pela organização.

## Assinatura

Os EXEs gerados localmente não são assinados. Para distribuição corporativa, assine-os com um certificado de code signing usando `signtool.exe` antes da publicação.
