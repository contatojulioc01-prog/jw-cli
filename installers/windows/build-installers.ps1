param(
    [string]$OutputDirectory = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'dist\installers'),
    [switch]$KeepBuild
)

$ErrorActionPreference = 'Stop'
$workspace = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$appSource = Join-Path $workspace 'jw-cli'
$nodeSource = (Get-Command node.exe -ErrorAction Stop).Source
$tar = (Get-Command tar.exe -ErrorAction Stop).Source
$buildRoot = Join-Path $PSScriptRoot '.build'

if (-not (Test-Path -LiteralPath (Join-Path $appSource 'node_modules'))) { throw 'Execute npm ci em jw-cli antes de construir os instaladores.' }
if (Test-Path -LiteralPath $buildRoot) { Remove-Item -LiteralPath $buildRoot -Recurse -Force }
New-Item -ItemType Directory -Path $buildRoot, $OutputDirectory -Force | Out-Null

function New-EmbeddedInstaller {
    param([string]$Name, [string[]]$ResourcePaths, [string]$TargetPath)
    $provider = New-Object Microsoft.CSharp.CSharpCodeProvider
    $parameters = New-Object System.CodeDom.Compiler.CompilerParameters
    $parameters.GenerateExecutable = $true
    $parameters.GenerateInMemory = $false
    $parameters.OutputAssembly = $TargetPath
    $validResources = @($ResourcePaths | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    if ($validResources.Count -ne $ResourcePaths.Count) { throw 'A lista de recursos contém um caminho vazio.' }
    $resourceOptions = @($validResources | ForEach-Object { '/resource:"' + $_ + '"' }) -join ' '
    $parameters.CompilerOptions = '/target:winexe /platform:x64 /optimize+ ' + $resourceOptions
    [void]$parameters.ReferencedAssemblies.Add('System.dll')
    [void]$parameters.ReferencedAssemblies.Add('System.Core.dll')
    [void]$parameters.ReferencedAssemblies.Add('System.Windows.Forms.dll')
    $sourcePath = Join-Path $PSScriptRoot 'installer-bootstrap.cs'
    $result = $provider.CompileAssemblyFromFile($parameters, $sourcePath)
    if ($result.Errors.HasErrors) {
        $messages = @($result.Errors | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine
        throw "Falha ao compilar $Name`n$messages"
    }
    if (-not (Test-Path -LiteralPath $TargetPath)) { throw "O compilador não gerou $TargetPath" }
}

try {
    $payloadStage = Join-Path $buildRoot 'client-payload'
    $clientSource = Join-Path $buildRoot 'client-source'
    $serverSource = Join-Path $buildRoot 'server-source'
    New-Item -ItemType Directory -Path (Join-Path $payloadStage 'app'), $clientSource, $serverSource -Force | Out-Null
    Copy-Item -LiteralPath $nodeSource -Destination (Join-Path $payloadStage 'node.exe')
    Copy-Item -Path (Join-Path $appSource '*') -Destination (Join-Path $payloadStage 'app') -Recurse -Force

    $payloadZip = Join-Path $clientSource 'client-payload.zip'
    Push-Location $payloadStage
    try {
        & $tar -a -c -f $payloadZip '.'
        if ($LASTEXITCODE -ne 0) { throw 'Falha ao compactar o payload cliente.' }
    }
    finally { Pop-Location }
    $clientScript = Join-Path $clientSource 'install-client.ps1'
    $serverScript = Join-Path $serverSource 'install-server.ps1'
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install-client.ps1') -Destination $clientScript
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install-server.ps1') -Destination $serverScript

    New-EmbeddedInstaller -Name 'JW CLI Setup - Windows 11 x64' -ResourcePaths @($payloadZip, $clientScript) -TargetPath (Join-Path $OutputDirectory 'JW-CLI-Setup-Windows11-x64.exe')
    New-EmbeddedInstaller -Name 'JW Server Setup - Windows Server 2019' -ResourcePaths @($serverScript) -TargetPath (Join-Path $OutputDirectory 'JW-Server-Setup-2019-x64.exe')

    Get-ChildItem -LiteralPath $OutputDirectory -Filter '*.exe' | ForEach-Object {
        $hash = Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256
        [pscustomobject]@{ File = $_.Name; SizeMB = [math]::Round($_.Length / 1MB, 2); SHA256 = $hash.Hash }
    } | Format-Table -AutoSize
}
finally {
    if (-not $KeepBuild -and (Test-Path -LiteralPath $buildRoot)) { Remove-Item -LiteralPath $buildRoot -Recurse -Force }
}
