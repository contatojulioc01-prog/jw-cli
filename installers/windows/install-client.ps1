param(
    [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'Programs\JW CLI'),
    [string]$PayloadPath = (Join-Path $PSScriptRoot 'client-payload.zip'),
    [switch]$NoPathUpdate
)

$ErrorActionPreference = 'Stop'

function Add-UserPathEntry {
    param([string]$Entry)
    $current = [Environment]::GetEnvironmentVariable('Path', 'User')
    $items = @($current -split ';' | Where-Object { $_ })
    if (-not ($items | Where-Object { $_.TrimEnd('\') -ieq $Entry.TrimEnd('\') })) {
        [Environment]::SetEnvironmentVariable('Path', (($items + $Entry) -join ';'), 'User')
    }
}

if (-not (Test-Path -LiteralPath $PayloadPath)) {
    throw "Payload não encontrado: $PayloadPath"
}

$parent = Split-Path -Parent $InstallRoot
$staging = Join-Path $parent ('.jw-cli-staging-' + [guid]::NewGuid().ToString('N'))
$previous = $null

try {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    New-Item -ItemType Directory -Path $staging -Force | Out-Null
    Expand-Archive -LiteralPath $PayloadPath -DestinationPath $staging -Force

    $nodePath = Join-Path $staging 'node.exe'
    $entryPoint = Join-Path $staging 'app\bin\jw.js'
    $packagePath = Join-Path $staging 'app\package.json'
    if (-not (Test-Path -LiteralPath $nodePath) -or -not (Test-Path -LiteralPath $entryPoint) -or -not (Test-Path -LiteralPath $packagePath)) {
        throw 'O payload do JW CLI está incompleto.'
    }
    $packageVersion = (Get-Content -LiteralPath $packagePath -Raw | ConvertFrom-Json).version
    if ([string]::IsNullOrWhiteSpace($packageVersion)) { throw 'A versão do JW CLI não foi encontrada no payload.' }

    $launcher = @'
@echo off
"%~dp0node.exe" "%~dp0app\bin\jw.js" %*
'@
    [IO.File]::WriteAllText((Join-Path $staging 'jw.cmd'), $launcher, [Text.Encoding]::ASCII)

    $uninstaller = @'
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$current = [Environment]::GetEnvironmentVariable('Path', 'User')
$items = @($current -split ';' | Where-Object { $_ -and $_.TrimEnd('\') -ine $root.TrimEnd('\') })
[Environment]::SetEnvironmentVariable('Path', ($items -join ';'), 'User')
Remove-Item -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\JWCLI' -Recurse -Force -ErrorAction SilentlyContinue
Start-Process cmd.exe -WindowStyle Hidden -ArgumentList '/c', "timeout /t 2 /nobreak >nul & rmdir /s /q `"$root`""
'@
    [IO.File]::WriteAllText((Join-Path $staging 'uninstall.ps1'), $uninstaller, [Text.UTF8Encoding]::new($false))

    if (Test-Path -LiteralPath $InstallRoot) {
        $previous = "$InstallRoot.previous.$([guid]::NewGuid().ToString('N'))"
        Move-Item -LiteralPath $InstallRoot -Destination $previous
    }
    Move-Item -LiteralPath $staging -Destination $InstallRoot

    if (-not $NoPathUpdate) {
        Add-UserPathEntry -Entry $InstallRoot
        $uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\JWCLI'
        New-Item -Path $uninstallKey -Force | Out-Null
        New-ItemProperty -Path $uninstallKey -Name DisplayName -Value 'JW CLI' -PropertyType String -Force | Out-Null
        New-ItemProperty -Path $uninstallKey -Name DisplayVersion -Value $packageVersion -PropertyType String -Force | Out-Null
        New-ItemProperty -Path $uninstallKey -Name Publisher -Value 'JW CLI' -PropertyType String -Force | Out-Null
        $uninstallCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $InstallRoot 'uninstall.ps1')`""
        New-ItemProperty -Path $uninstallKey -Name UninstallString -Value $uninstallCommand -PropertyType String -Force | Out-Null
    }

    $version = & (Join-Path $InstallRoot 'node.exe') (Join-Path $InstallRoot 'app\bin\jw.js') --version
    if ($LASTEXITCODE -ne 0) { throw 'A validação do JW CLI instalado falhou.' }
    if ($previous -and (Test-Path -LiteralPath $previous)) { Remove-Item -LiteralPath $previous -Recurse -Force }

    Write-Host ''
    Write-Host "JW CLI $version instalado com sucesso em:" -ForegroundColor Green
    Write-Host "  $InstallRoot"
    Write-Host 'Abra um novo terminal e execute: jw --help' -ForegroundColor Cyan
}
catch {
    if ((Test-Path -LiteralPath $InstallRoot) -and $previous) {
        Remove-Item -LiteralPath $InstallRoot -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $previous) { Move-Item -LiteralPath $previous -Destination $InstallRoot }
    }
    throw
}
finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
}
