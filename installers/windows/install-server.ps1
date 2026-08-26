param(
    [string]$DeployUser,
    [string]$DeployPath,
    [int]$SshPort = 22,
    [string]$PublicKeyPath,
    [switch]$PlanOnly
)

$ErrorActionPreference = 'Stop'

if (-not $DeployUser) { $DeployUser = if ($PlanOnly) { 'jwdeploy' } else { Read-Host 'Usuário de deploy [jwdeploy]' } }
if (-not $DeployUser) { $DeployUser = 'jwdeploy' }
if (-not $DeployPath) { $DeployPath = if ($PlanOnly) { 'C:\inetpub\wwwroot\app' } else { Read-Host 'Pasta da aplicação [C:\inetpub\wwwroot\app]' } }
if (-not $DeployPath) { $DeployPath = 'C:\inetpub\wwwroot\app' }
if ($SshPort -lt 1 -or $SshPort -gt 65535) { throw 'A porta SSH deve estar entre 1 e 65535.' }

Write-Host 'Plano de provisionamento do JW Server:' -ForegroundColor Cyan
Write-Host "  Usuário: $DeployUser"
Write-Host "  Aplicação: $DeployPath"
Write-Host "  Backups: $(Join-Path $DeployPath 'BKP')"
Write-Host "  Porta SSH: $SshPort"
if ($PlanOnly) { Write-Host 'Modo PlanOnly: nenhuma alteração realizada.' -ForegroundColor Yellow; exit 0 }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host 'Solicitando privilégios de administrador...' -ForegroundColor Yellow
    $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-DeployUser', "`"$DeployUser`"", '-DeployPath', "`"$DeployPath`"", '-SshPort', $SshPort)
    if ($PublicKeyPath) { $arguments += @('-PublicKeyPath', "`"$PublicKeyPath`"") }
    $process = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList $arguments
    exit $process.ExitCode
}

$capability = Get-WindowsCapability -Online | Where-Object { $_.Name -like 'OpenSSH.Server*' } | Select-Object -First 1
if (-not $capability) { throw 'O recurso OpenSSH Server não foi encontrado nesta instalação do Windows Server.' }
if ($capability.State -ne 'Installed') {
    Write-Host 'Instalando o recurso OpenSSH Server...' -ForegroundColor Cyan
    Add-WindowsCapability -Online -Name $capability.Name | Out-Null
}

Set-Service -Name sshd -StartupType Automatic
Start-Service -Name sshd

$firewallName = 'JW CLI - OpenSSH Server'
if (-not (Get-NetFirewallRule -DisplayName $firewallName -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $firewallName -Direction Inbound -Protocol TCP -LocalPort $SshPort -Action Allow | Out-Null
}

$existingUser = Get-LocalUser -Name $DeployUser -ErrorAction SilentlyContinue
if (-not $existingUser) {
    $password = Read-Host "Senha inicial para $DeployUser" -AsSecureString
    if ($password.Length -eq 0) { throw 'A senha inicial não pode ser vazia.' }
    New-LocalUser -Name $DeployUser -Password $password -Description 'Usuário de deploy do JW CLI' -PasswordNeverExpires:$false | Out-Null
}

New-Item -ItemType Directory -Path $DeployPath -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $DeployPath 'BKP') -Force | Out-Null
$account = "$env:COMPUTERNAME\$DeployUser"
$acl = Get-Acl -LiteralPath $DeployPath
$rule = [Security.AccessControl.FileSystemAccessRule]::new($account, 'Modify', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$acl.SetAccessRule($rule)
Set-Acl -LiteralPath $DeployPath -AclObject $acl

if (-not $PublicKeyPath) { $PublicKeyPath = Read-Host 'Caminho de uma chave pública .pub (Enter para usar senha)' }
if ($PublicKeyPath) {
    if (-not (Test-Path -LiteralPath $PublicKeyPath)) { throw "Chave pública não encontrada: $PublicKeyPath" }
    $userHome = Join-Path 'C:\Users' $DeployUser
    $sshDirectory = Join-Path $userHome '.ssh'
    $authorizedKeys = Join-Path $sshDirectory 'authorized_keys'
    New-Item -ItemType Directory -Path $sshDirectory -Force | Out-Null
    Get-Content -LiteralPath $PublicKeyPath -Raw | Add-Content -LiteralPath $authorizedKeys -Encoding ascii
    & icacls.exe $sshDirectory /inheritance:r /grant:r "${account}:(OI)(CI)F" 'SYSTEM:(OI)(CI)F' | Out-Null
    & icacls.exe $authorizedKeys /inheritance:r /grant:r "${account}:F" 'SYSTEM:F' | Out-Null
}

if ($SshPort -ne 22) {
    $sshdConfig = Join-Path $env:ProgramData 'ssh\sshd_config'
    $content = Get-Content -LiteralPath $sshdConfig
    $content = @($content | Where-Object { $_ -notmatch '^\s*#?\s*Port\s+\d+' }) + "Port $SshPort"
    [IO.File]::WriteAllLines($sshdConfig, $content, [Text.UTF8Encoding]::new($false))
    Restart-Service sshd
}

$programData = Join-Path $env:ProgramData 'JW Server'
New-Item -ItemType Directory -Path $programData -Force | Out-Null
$addresses = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.AddressState -eq 'Preferred' } | Select-Object -ExpandProperty IPAddress)
$summary = [ordered]@{ user = $DeployUser; remotePath = $DeployPath; port = $SshPort; os = 'windows'; addresses = $addresses }
$summary | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $programData 'connection.json') -Encoding utf8

Write-Host ''
Write-Host 'JW Server provisionado com sucesso.' -ForegroundColor Green
Write-Host "Configuração salva em: $(Join-Path $programData 'connection.json')"
Write-Host "Use no cliente: protocolo ssh, usuário $DeployUser, porta $SshPort e caminho $DeployPath"
