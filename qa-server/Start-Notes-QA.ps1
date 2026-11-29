param(
  [string]$World,
  [string]$FoundryApp = 'C:\Program Files\Foundry Virtual Tabletop\resources\app',
  [string]$Node,
  [ValidateRange(1024,65535)][int]$Port = 30000
)
$ErrorActionPreference = 'Stop'
$systemDirectory = Split-Path -Parent $PSScriptRoot
$dataDirectory = Split-Path -Parent (Split-Path -Parent $systemDirectory)
$data = Split-Path -Parent $dataDirectory
$manifest = Get-Content -LiteralPath (Join-Path $systemDirectory 'system.json') -Raw | ConvertFrom-Json
if ($manifest.id -ne 'realm-guard' -or $manifest.version -ne '1.13.17' -or
    (Split-Path -Leaf $dataDirectory) -ne 'Data' -or (Split-Path -Leaf $systemDirectory) -ne 'realm-guard') {
  throw 'Install Realm Guard 1.13.17 directly in Foundry Data/systems/realm-guard first.'
}
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
  throw "Close the Foundry instance on port $Port before starting it with Notes."
}
$worlds = @(Get-ChildItem -LiteralPath (Join-Path $dataDirectory 'worlds') -Directory | ForEach-Object {
  $file = Join-Path $_.FullName 'world.json'
  if (Test-Path -LiteralPath $file) {
    $candidate = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if ($candidate.system -eq 'realm-guard' -and $candidate.id -eq $_.Name) { $candidate.id }
  }
})
if (!$World) {
  if ($worlds.Count -eq 1) { $World = $worlds[0] }
  else { Write-Host ($worlds -join ', '); $World = Read-Host 'Realm Guard test world ID' }
}
if ($World -notin $worlds -or $World -notmatch '^[a-z0-9][a-z0-9-]*$') { throw 'Choose a local Realm Guard test world.' }
if (!(Test-Path -LiteralPath (Join-Path $FoundryApp 'dist/init.mjs'))) { throw 'Set -FoundryApp to the installed Foundry app directory.' }
if (!$Node) {
  $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($nodeCommand) { $Node = $nodeCommand.Source }
  elseif (Get-Command Get-AppxPackage -ErrorAction SilentlyContinue) {
    $Node = Get-AppxPackage -Name '*CodexPrimaryRuntime*' | ForEach-Object {
      Join-Path $_.InstallLocation 'dependencies/node/bin/node.exe'
    } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  }
}
if (!$Node) { throw 'A local Node.js runtime is required. Use -Node to select it.' }

$store = Join-Path $data "Config/realm-guard-private-notes/$World.json"
if (!(Test-Path -LiteralPath $store)) {
  $backupDirectory = Join-Path $data 'Backups/realm-guard-qa'
  New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null
  $name = "$World-before-notes-$(Get-Date -Format 'yyyyMMdd-HHmmss-fff').zip"
  $backup = Join-Path $backupDirectory $name
  & tar.exe -a -cf $backup -C $dataDirectory "worlds/$World"
  if ($LASTEXITCODE) { throw 'The local pre-migration backup did not complete.' }
  Write-Host "World backup: $backup"
}
Write-Host "Open http://127.0.0.1:$Port/join"
& $Node (Join-Path $PSScriptRoot 'launch.mjs') $FoundryApp $data $World $Port
if ($LASTEXITCODE) { throw "Foundry exited with code $LASTEXITCODE." }
