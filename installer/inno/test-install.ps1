# SPDX-License-Identifier: MPL-2.0
#requires -Version 5.1
<#
.SYNOPSIS
  The acceptance of the setup.exe (Phase 12, P23; N412): installs, checks, uninstalls, checks again.

.DESCRIPTION
  Meant for a disposable Windows machine (the runner of .github/workflows/dist-setup.yml). It really
  installs OTheater only for the current user (/CURRENTUSER), creates the real Scheduled Task
  `otheater-daemon`, the encrypted vault (`ot vault init`, with a test password made here) and the
  Start menu shortcuts, and removes them at the end; then twice more for all users (/ALLUSERS, in
  Program Files, the PATH of the machine) with the service with no login, SERVICE_MODE=boot (N413: only
  for all users). The service id and the data folder are fixed in the setup, so the runner has to be the
  disposable one (an administrator); it refuses to run without CI=true (or -Force), and never on a
  machine where OTheater is already installed. The data folder (%LOCALAPPDATA%\OTheater) is given a
  marker file before the uninstall and has to keep it.

  It is the test of the .msi of WiX (Phase 10, P4; Phase 10b, P5) carried over to Inno Setup: the
  same checks, with the parameters of the setup (/VAULT=..., /SERVICE_MODE=...) in place of the
  properties of msiexec, and the exit codes of Inno Setup (1 for a refused parameter, 20 + the code of
  the service with no login) in place of 1603.

.PARAMETER Setup
  The setup.exe to test.
.PARAMETER SemVer
  The version `ot --version` has to print.
.PARAMETER Force
  Runs outside CI (a Windows virtual machine of yours).
.PARAMETER TimeoutMinutes
  How long one setup or uninstall may run before the test stops it and prints the end of its log
  (default 10; a normal install or removal takes under a minute). [proposta]
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $Setup,
  [Parameter(Mandatory = $true)] [string] $SemVer,
  [switch] $Force,
  [ValidateRange(1, 120)] [int] $TimeoutMinutes = 10
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($env:CI -ne 'true' -and -not $Force) {
  throw 'This installs a real program and a real Scheduled Task: run it on a CI runner (CI=true) or pass -Force on a disposable machine.'
}

$TaskName = 'otheater-daemon'
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\OTheater'
$AllUsersDir = Join-Path $env:ProgramFiles 'OTheater'
$DataDir = Join-Path $env:LOCALAPPDATA 'OTheater'
$VaultFile = Join-Path $DataDir 'vault.enc'
$UninstallId = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{18E858E0-7920-4437-A036-3495AA593B00}_is1'
$UninstallKey = "HKCU:\$UninstallId"
$AllUsersUninstallKey = "HKLM:\$UninstallId"
$StartMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'OTheater'
$AllUsersStartMenu = Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'OTheater'
# The desktop app (Phase 13, P7): the folder beside ot.exe and the protocol otheater:// of the user.
$ProtocolKey = 'HKCU:\Software\Classes\otheater'
# Test values made here, never a real secret; they go by the environment, never on the command line.
$vaultSecret = 'otheater-test-vault-password'
$Setup = (Resolve-Path $Setup).Path
$LogDir = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$failures = New-Object System.Collections.Generic.List[string]

function Step([string] $Name) { Write-Host "`n=== $Name" }
function Check([bool] $Condition, [string] $Message) {
  if ($Condition) { Write-Host "ok   $Message" }
  else { Write-Host "FAIL $Message"; $script:failures.Add($Message) }
}

function Write-OtProcesses {
  # The processes of OTheater (ot.exe and the launcher) with their command lines: what holds a file.
  $found = @(Get-CimInstance Win32_Process -Filter "Name = 'ot.exe' OR Name = 'ot-job-launcher.exe' OR Name = 'ot-service-host.exe'" -ErrorAction SilentlyContinue)
  if ($found.Count -eq 0) { Write-Host 'no ot.exe, ot-job-launcher.exe or ot-service-host.exe is running'; return }
  foreach ($p in $found) { Write-Host "running: pid $($p.ProcessId) parent $($p.ParentProcessId) $($p.CommandLine)" }
}

# Runs an Inno Setup program (the setup or its uninstaller) silently, with a log and a bounded wait.
function Invoke-Inno([string] $FilePath, [string[]] $Arguments, [string] $LogName) {
  $log = Join-Path $LogDir $LogName
  $all = $Arguments + @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$log`"")
  $process = Start-Process -FilePath $FilePath -ArgumentList $all -PassThru
  # Read the handle now, or ExitCode stays empty once the process has ended.
  $null = $process.Handle
  if (-not $process.WaitForExit($TimeoutMinutes * 60 * 1000)) {
    Write-Host "::error::$(Split-Path -Leaf $FilePath) $($Arguments -join ' ') did not end in $TimeoutMinutes minute(s); the end of the log:"
    if (Test-Path $log) { Get-Content $log -Tail 120 | ForEach-Object { Write-Host $_ } }
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    return -1
  }
  if ($process.ExitCode -ne 0) {
    Write-Host "$(Split-Path -Leaf $FilePath) exited with $($process.ExitCode); the end of the log:"
    if (Test-Path $log) { Get-Content $log -Tail 80 | ForEach-Object { Write-Host $_ } }
  }
  return $process.ExitCode
}

function Invoke-Setup([string[]] $Arguments, [string] $LogName) {
  return Invoke-Inno $Setup $Arguments $LogName
}

# The uninstaller of Inno Setup copies itself to %TEMP% and the first process ends before the removal
# does [N]: wait (bounded) until ot.exe and the uninstaller itself are gone from the install folder.
function Invoke-Uninstall([string] $LogName, [string] $Folder = $InstallDir) {
  $uninstaller = Join-Path $Folder 'unins000.exe'
  if (-not (Test-Path -LiteralPath $uninstaller)) {
    Write-Host "::error::no uninstaller at $uninstaller"
    return -1
  }
  $code = Invoke-Inno $uninstaller @() $LogName
  $gone = $false
  for ($i = 0; $i -lt $TimeoutMinutes * 60 -and -not $gone; $i++) {
    $gone = -not (Test-Path -LiteralPath $uninstaller) -and -not (Test-Path -LiteralPath (Join-Path $Folder 'ot.exe'))
    if (-not $gone) { Start-Sleep -Seconds 1 }
  }
  if (-not $gone) { Write-Host "::error::the removal did not end in $TimeoutMinutes minute(s)" }
  return $code
}

function Test-TaskExists {
  & schtasks.exe /Query /TN $TaskName *> $null
  return ($LASTEXITCODE -eq 0)
}

function Get-PathEntries([string] $Scope) {
  $path = [Environment]::GetEnvironmentVariable('Path', $Scope)
  if ([string]::IsNullOrEmpty($path)) { return @() }
  return @($path -split ';' | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') })
}
function Get-UserPathEntries { return Get-PathEntries 'User' }

# The log of a setup that got a password: it says the step ran, and the password is nowhere in it.
function Test-LogWithoutSecret([string] $Log, [string] $Ran) {
  Check ((Test-Path $Log) -and (Select-String -Path $Log -Pattern $Ran -SimpleMatch -Quiet)) "the log says: $Ran"
  Check (-not (Test-Path $Log) -or -not (Select-String -Path $Log -SimpleMatch $vaultSecret -Quiet)) 'the log of the setup has no trace of the password'
}

Step 'Before: a clean machine'
Check (-not (Test-Path $InstallDir)) "no $InstallDir yet"
Check (-not (Test-TaskExists)) "no task $TaskName yet"
Check (-not (Test-Path $UninstallKey)) 'no uninstall entry of OTheater yet'
Check (-not (Test-Path $AllUsersDir)) "no $AllUsersDir yet"
Check (-not (Test-Path $AllUsersUninstallKey)) 'no uninstall entry of OTheater for all users yet'
Check (-not (Test-Path $VaultFile)) 'no encrypted vault yet'
Check (-not (Test-Path $ProtocolKey)) 'no otheater:// protocol of the user yet'
Check (-not (Test-Path 'HKLM:\Software\Classes\otheater')) 'no otheater:// protocol of the machine yet'
Check (-not (Test-Path $StartMenu)) 'no Start menu folder of the user yet'
Check (-not (Test-Path $AllUsersStartMenu)) 'no Start menu folder of all users yet'
if ($failures.Count -gt 0) { throw 'The machine is not clean: not installing over it.' }
$pathBefore = (Get-UserPathEntries) -join ';'
$machinePathBefore = (Get-PathEntries 'Machine') -join ';'

Step 'An unknown PREFETCH_ADAPTERS stops the setup before anything is done (N324)'
# InitializeSetup refuses it: Inno Setup ends with 1 (Setup failed to initialize) and installs nothing.
$code = Invoke-Setup @('/PREFETCH_ADAPTERS=gemini') 'setup-refused.log'
Check ($code -eq 1) "setup /PREFETCH_ADAPTERS=gemini exited with 1 (got $code)"
Check (-not (Test-Path $InstallDir)) "still no $InstallDir"
Check (-not (Test-TaskExists)) "still no task $TaskName"
if ($failures.Count -gt 0) { throw 'The refused setup left something behind: not installing over it.' }

Step 'An unknown SERVICE_MODE stops the setup before anything is done (Phase 10b, P5)'
$code = Invoke-Setup @('/SERVICE_MODE=weekly') 'setup-refused-mode.log'
Check ($code -eq 1) "setup /SERVICE_MODE=weekly exited with 1 (got $code)"
Check (-not (Test-Path $InstallDir)) "still no $InstallDir"
Check (-not (Test-TaskExists)) "still no task $TaskName"
if ($failures.Count -gt 0) { throw 'The refused setup left something behind: not installing over it.' }

Step 'The service with no login only for all users: /CURRENTUSER /SERVICE_MODE=boot is refused (N413)'
$code = Invoke-Setup @('/CURRENTUSER', '/SERVICE_MODE=boot') 'setup-refused-boot-user.log'
Check ($code -eq 1) "setup /CURRENTUSER /SERVICE_MODE=boot exited with 1 (got $code)"
Check (-not (Test-Path $InstallDir)) "still no $InstallDir"
Check (-not (Test-TaskExists)) "still no task $TaskName"
if ($failures.Count -gt 0) { throw 'The refused setup left something behind: not installing over it.' }

Step 'Install only for me: setup /VERYSILENT /CURRENTUSER /VAULT=encrypted-file /PREFETCH_ADAPTERS=0'
# The choices of the install (N322) as parameters: the vault is written by `ot vault use` and created by
# `ot vault init` with OT_VAULT_PASSWORD (N413), and the adapters are not downloaded (no npm registry
# in a test).
$installLog = Join-Path $LogDir 'setup-install.log'
$env:OT_VAULT_PASSWORD = $vaultSecret
try {
  $code = Invoke-Setup @('/CURRENTUSER', '/VAULT=encrypted-file', '/PREFETCH_ADAPTERS=0') 'setup-install.log'
} finally {
  Remove-Item Env:\OT_VAULT_PASSWORD -ErrorAction SilentlyContinue
}
Check ($code -eq 0) "setup exited with 0 (got $code)"
foreach ($file in 'ot.exe', 'ot-job-launcher.exe', 'ot-service-host.exe', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'unins000.exe') {
  Check (Test-Path (Join-Path $InstallDir $file) -PathType Leaf) "installed $file"
}
Check (Test-Path $UninstallKey) 'the uninstall entry of OTheater is in the registry of the user'
if (Test-Path $UninstallKey) {
  $entry = Get-ItemProperty -Path $UninstallKey
  Check ($entry.DisplayVersion -eq $SemVer) "the uninstall entry says version $SemVer (got $($entry.DisplayVersion))"
}
Check ((Get-UserPathEntries) -contains $InstallDir) 'the install folder is in the PATH of the user'
Check (-not ((Get-PathEntries 'Machine') -contains $InstallDir)) 'and not in the PATH of the machine'
Check ((Get-ItemProperty -Path 'HKCU:\Software\OTheater' -ErrorAction SilentlyContinue).InstallScope -eq 'user') 'HKCU\Software\OTheater says InstallScope = user'
# The shortcuts of the Start menu (N413): web and terminal, and the uninstaller.
foreach ($name in 'OTheater (web).lnk', 'OTheater (terminal).lnk') {
  Check (Test-Path (Join-Path $StartMenu $name) -PathType Leaf) "the Start menu has $name"
}
if (Test-Path (Join-Path $StartMenu 'OTheater (web).lnk')) {
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $StartMenu 'OTheater (web).lnk'))
  Check ($shortcut.TargetPath -eq (Join-Path $InstallDir 'ot.exe') -and $shortcut.Arguments -eq 'web') 'OTheater (web) runs ot web'
}
# The web interface (Phase 13, P7b; N463): a folder beside ot.exe, where the daemon looks for it; it is in every setup.
foreach ($file in 'index.html', 'THIRD_PARTY_NOTICES-web.md') {
  Check (Test-Path (Join-Path $InstallDir "web\$file") -PathType Leaf) "installed web\$file"
}
# The desktop app (P7): the component "desktop" is checked by default, so the silent install has it.
$DesktopExe = Join-Path $InstallDir 'desktop\otheater.exe'
foreach ($file in 'otheater.exe', 'LICENSE', 'LICENSES.chromium.html', 'THIRD_PARTY_NOTICES-desktop.md') {
  Check (Test-Path (Join-Path $InstallDir "desktop\$file") -PathType Leaf) "installed desktop\$file"
}
Check (Test-Path (Join-Path $StartMenu 'OTheater.lnk') -PathType Leaf) 'the Start menu has OTheater (the desktop app)'
if (Test-Path (Join-Path $StartMenu 'OTheater.lnk')) {
  $appShortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $StartMenu 'OTheater.lnk'))
  Check ($appShortcut.TargetPath -eq $DesktopExe) 'OTheater runs the desktop\otheater.exe of the install folder'
}
# The app is whole, not a stub: a Windows executable (the "MZ" header) of a real size, with its asar beside it.
if (Test-Path $DesktopExe) {
  $stream = [System.IO.File]::OpenRead($DesktopExe)
  try { $header = New-Object byte[] 2; $null = $stream.Read($header, 0, 2) } finally { $stream.Dispose() }
  Check ($header[0] -eq 0x4D -and $header[1] -eq 0x5A) 'desktop\otheater.exe is a Windows executable (MZ header)'
  Check ((Get-Item $DesktopExe).Length -gt 1MB) 'desktop\otheater.exe is bigger than 1 MB'
}
Check (Test-Path (Join-Path $InstallDir 'desktop\resources\app.asar') -PathType Leaf) 'installed desktop\resources\app.asar (the code of the app)'
Check (Test-Path $ProtocolKey) 'HKCU\Software\Classes\otheater (the protocol otheater://) is registered'
if (Test-Path $ProtocolKey) {
  Check ($null -ne (Get-ItemProperty -Path $ProtocolKey).'URL Protocol') 'the protocol key has the URL Protocol value'
  $protocolCommand = (Get-ItemProperty -Path "$ProtocolKey\shell\open\command").'(default)'
  Write-Host "protocol command: $protocolCommand"
  Check ($protocolCommand -eq "`"$DesktopExe`" `"%1`"") 'otheater:// opens the desktop app with the address'
  $protocolIcon = (Get-ItemProperty -Path "$ProtocolKey\DefaultIcon" -ErrorAction SilentlyContinue).'(default)'
  Check ($protocolIcon -eq "$DesktopExe,0") 'otheater:// has the icon of the desktop app'
}
# For me only: nothing of the app in the registry or the Start menu of the machine.
Check (-not (Test-Path 'HKLM:\Software\Classes\otheater')) 'no otheater:// protocol in HKLM for an install only for me'
Check (-not (Test-Path $AllUsersStartMenu)) 'no Start menu folder of all users for an install only for me'
# The app finds the ot.exe beside it: desktop\ is inside the folder of ot.exe (the resolver looks one folder up).
Check (Test-Path (Join-Path (Split-Path -Parent $DesktopExe) '..\ot.exe')) 'ot.exe is one folder above the desktop app'
Check (Test-TaskExists) "the Scheduled Task $TaskName exists"
if (Test-TaskExists) {
  $action = (Get-ScheduledTask -TaskName $TaskName).Actions[0]
  $line = "$($action.Execute) $($action.Arguments)"
  Write-Host "task action: $line"
  Check ($line -like '*OTheater\ot.exe*daemon*') 'the task runs the installed ot.exe with the daemon command'
}

Step 'ot --version, by name from the PATH of the user'
# The session of this script has the PATH of before the install: take the one the registry has now.
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$resolved = Get-Command ot -ErrorAction SilentlyContinue
Check ($null -ne $resolved -and $resolved.Source -eq (Join-Path $InstallDir 'ot.exe')) 'ot resolves to the installed ot.exe'
$versionOutput = (& (Join-Path $InstallDir 'ot.exe') --version | Out-String).Trim()
Write-Host "ot --version: $versionOutput"
Check ($versionOutput -eq $SemVer -or $versionOutput.Contains($SemVer)) "ot --version prints $SemVer"

Step 'The vault chosen at the install (N322)'
$configPath = Join-Path $DataDir 'config.yaml'
Check (Test-Path $configPath -PathType Leaf) 'the install wrote config.yaml (/VAULT=encrypted-file)'
if (Test-Path $configPath) {
  $configText = Get-Content -Raw -Path $configPath
  Check ($configText -match 'vault:\s*encrypted-file') 'config.yaml has adapters.vault: encrypted-file'
}
$vaultJson = & (Join-Path $InstallDir 'ot.exe') vault status --json | Out-String
Write-Host $vaultJson.Trim()
Check ($vaultJson -match '"vault":\s*"encrypted-file"') 'ot vault status says encrypted-file'
# The master password of the install created the encrypted file (N413), and never reached the log.
Check (Test-Path $VaultFile -PathType Leaf) 'the install created vault.enc (ot vault init)'
Test-LogWithoutSecret $installLog 'ot vault init exited with 0'
# The rest of the test (and the service with no login, below) starts with no encrypted vault.
Remove-Item -LiteralPath $VaultFile -Force -ErrorAction SilentlyContinue

Step 'The service status, and the data folder'
$statusJson = & (Join-Path $InstallDir 'ot.exe') service status --json | Out-String
Write-Host $statusJson.Trim()
Check ($statusJson -match '"installed":\s*true') 'ot service status says the service is installed'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
Set-Content -Path (Join-Path $DataDir 'marker.txt') -Value 'kept'

Step 'Start the daemon through the task (it has to be stopped by the uninstall)'
# The same config as the smoke test of the executable: the file vault, no keyring prompt, no backup.
@"
ui:
  locale: en
adapters:
  vault: encrypted-file
vault:
  scrypt: { N: 16384, r: 8, p: 1 }
backup:
  when: manual
  content: store_only
"@ | Set-Content -Path (Join-Path $DataDir 'config.yaml') -Encoding utf8
& (Join-Path $InstallDir 'ot.exe') service start
$running = $false
for ($i = 0; $i -lt 60 -and -not $running; $i++) {
  Start-Sleep -Seconds 1
  $running = (& (Join-Path $InstallDir 'ot.exe') service status --json | Out-String) -match '"running":\s*true'
}
# [N] A runner may have no session for the user, and the task then does not start: a warning, not a
# failure (the install and the removal of the task are what this test is for).
if ($running) { Write-Host 'ok   the daemon is running' }
else { Write-Host '::warning::the daemon did not start from the task on this runner; the stop in the uninstall is not exercised' }

Step 'Install again over the running daemon (an upgrade stops it first)'
# PrepareToInstall runs `ot service stop` before the files are replaced.
$code = Invoke-Setup @('/VAULT=keep', '/PREFETCH_ADAPTERS=0') 'setup-reinstall.log'
$reinstallLog = Join-Path $LogDir 'setup-reinstall.log'
if (Test-Path $reinstallLog) {
  Get-Content $reinstallLog | Where-Object { $_ -match 'ot service|ot:|ot \(stderr\)|install folder|RestartManager' } | ForEach-Object { Write-Host "  log: $_" }
}
Check ($code -eq 0) "setup over the installed one exited with 0 (got $code)"
Check (Test-Path (Join-Path $InstallDir 'ot.exe')) 'ot.exe is still installed'
# An upgrade keeps the app and its entries (the app was a default component of the first install).
Check (Test-Path $DesktopExe -PathType Leaf) 'the desktop app is still installed after the upgrade'
Check (Test-Path (Join-Path $StartMenu 'OTheater.lnk') -PathType Leaf) 'the Start menu still has OTheater (the desktop app) after the upgrade'
Check ((Test-Path $ProtocolKey) -and ((Get-ItemProperty -Path "$ProtocolKey\shell\open\command").'(default)' -eq "`"$DesktopExe`" `"%1`"")) 'otheater:// still opens the desktop app after the upgrade'
Check (@(Get-UserPathEntries | Where-Object { $_ -eq $InstallDir }).Count -eq 1) 'the install folder is in the PATH of the user once'
Check ((Get-Content -Raw -Path (Join-Path $DataDir 'config.yaml')) -match 'vault:\s*encrypted-file') '/VAULT=keep kept the vault of the config'

Step 'What an update leaves beside ot.exe (N303): the uninstall has to take it away too'
# The names the applier gives them (packages/daemon/src/updates/apply/layout.ts, journal.ts, trust.ts,
# main.ts): the journal and the temporary one of a writer that was killed, the log, the copy of the old
# executable, and the staged executable with its two proofs. Made by hand: nothing here runs an update.
New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir 'previous'), (Join-Path $InstallDir 'staging') | Out-Null
$updateLeftovers = @(
  'update-state.json', 'update-state.json.4242.tmp', 'update-apply.log',
  'previous\ot.exe', 'staging\ot.exe', 'staging\manifest.json', 'staging\manifest.json.sig'
)
# The updater swaps the app folder too (P8): previous\desktop and staging\desktop, with files and a subfolder.
foreach ($folder in 'previous\desktop\resources', 'staging\desktop\resources') {
  New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir $folder) | Out-Null
  Set-Content -Path (Join-Path $InstallDir "$folder\app.asar") -Value 'left by an update'
}
# And the web (P7b): previous\web and staging\web.
foreach ($folder in 'previous\web\assets', 'staging\web\assets') {
  New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir $folder) | Out-Null
  Set-Content -Path (Join-Path $InstallDir "$folder\app.js") -Value 'left by an update'
}
foreach ($name in $updateLeftovers) { Set-Content -Path (Join-Path $InstallDir $name) -Value 'left by an update' }
Check (@($updateLeftovers | Where-Object { Test-Path (Join-Path $InstallDir $_) }).Count -eq $updateLeftovers.Count) 'the leftovers of an update are in place'
# A file that is not the OTheater's (decided by the owner on 2026-11-24): the uninstall must keep it, and
# with it the folder. Removed at the end.
$stranger = Join-Path $InstallDir 'not-ours.txt'
Set-Content -Path $stranger -Value 'a file of someone else'
Check (Test-Path $stranger) 'a file that is not the OTheater''s is in the install folder'

Step 'Uninstall: unins000.exe /VERYSILENT'
# The uninstaller runs `ot service uninstall` (which ends the task and its daemon) before the files go.
$installedExe = Join-Path $InstallDir 'ot.exe'
Write-OtProcesses
$code = Invoke-Uninstall 'setup-uninstall.log'
Write-OtProcesses
# What the uninstaller did about the daemon (`ot service uninstall` and the wait for the processes).
$uninstallLog = Join-Path $LogDir 'setup-uninstall.log'
if (Test-Path $uninstallLog) {
  Get-Content $uninstallLog | Where-Object { $_ -match 'ot |ot:|ot \(stderr\)|install folder' } | ForEach-Object { Write-Host "  log: $_" }
}
Check ($code -eq 0) "unins000.exe exited with 0 (got $code)"
Check (-not (Test-Path $installedExe)) 'ot.exe is gone'
Check (-not (Test-Path (Join-Path $InstallDir 'ot-job-launcher.exe'))) 'ot-job-launcher.exe is gone'
Check (-not (Test-Path (Join-Path $InstallDir 'ot-service-host.exe'))) 'ot-service-host.exe is gone'
Check (-not (Test-Path (Join-Path $InstallDir 'unins000.exe'))) 'the uninstaller is gone'
Check (-not (Test-Path (Join-Path $InstallDir 'unins000.dat'))) 'the data of the uninstaller is gone'
Check (Test-Path $stranger) 'the file that is not the OTheater''s stayed'
Check (Test-Path $InstallDir) 'the install folder stayed, with that file in it'
Check (-not (Test-Path (Join-Path $InstallDir 'previous'))) 'the empty previous folder is gone'
Check (-not (Test-Path (Join-Path $InstallDir 'staging'))) 'the empty staging folder is gone'
Check (-not (Test-Path (Join-Path $InstallDir 'desktop'))) 'the desktop app folder is gone, with what the updater left'
Check (-not (Test-Path (Join-Path $InstallDir 'web'))) 'the web folder is gone, with what the updater left'
Check (-not (Test-Path $ProtocolKey)) 'the protocol otheater:// is gone from HKCU\Software\Classes'
foreach ($name in $updateLeftovers) { Check (-not (Test-Path (Join-Path $InstallDir $name))) "$name (left by an update) is gone" }
Check (-not (Test-TaskExists)) "the Scheduled Task $TaskName is gone"
Check (-not (Test-Path $UninstallKey)) 'the uninstall entry is gone'
Check (-not (Test-Path 'HKCU:\Software\OTheater')) 'the registry key of OTheater is gone'
Check (-not (Test-Path $StartMenu)) 'the shortcuts of the Start menu are gone'
Check (-not ((Get-UserPathEntries) -contains $InstallDir)) 'the install folder left the PATH of the user'
Check (((Get-UserPathEntries) -join ';') -eq $pathBefore) 'the PATH of the user is what it was before'
Check (Test-Path (Join-Path $DataDir 'marker.txt')) 'the data folder kept its files'

# What the stranger case made: the file and then the folder it kept.
Remove-Item -LiteralPath $stranger -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $InstallDir -Force -ErrorAction SilentlyContinue
Check (-not (Test-Path $InstallDir)) 'the install folder is gone once the stranger file is removed'

Step 'Install without the desktop app: setup /VERYSILENT /CURRENTUSER /COMPONENTS= (P7)'
$code = Invoke-Setup @('/CURRENTUSER', '/COMPONENTS=', '/VAULT=keyring', '/LOGON_SERVICE=0', '/PREFETCH_ADAPTERS=0') 'setup-no-desktop.log'
Check ($code -eq 0) "setup /COMPONENTS= exited with 0 (got $code)"
Check (Test-Path (Join-Path $InstallDir 'ot.exe')) 'ot.exe is installed'
Check (-not (Test-Path (Join-Path $InstallDir 'desktop'))) 'no desktop folder without the component'
Check (Test-Path (Join-Path $InstallDir 'web\index.html') -PathType Leaf) 'the web is installed without the desktop component too (it is not a component)'
Check (-not (Test-Path $ProtocolKey)) 'no otheater:// protocol without the component'
Check (-not (Test-Path (Join-Path $StartMenu 'OTheater.lnk'))) 'no desktop shortcut in the Start menu without the component'
$code = Invoke-Uninstall 'setup-no-desktop-uninstall.log'
Check ($code -eq 0) "unins000.exe exited with 0 (got $code)"
Check (-not (Test-Path $InstallDir)) 'the install folder is gone'

# For all users with the service with no login (Phase 10b, P5; N413; docs/22; [proposta]). /ALLUSERS
# installs in Program Files with the PATH of the machine (the runner is an administrator, so the setup
# runs elevated); /SERVICE_MODE=boot writes service.autostart: boot, creates the encrypted vault and
# seals its password (OT_VAULT_PASSWORD, never on the command line) and registers the boot task. The
# data folder stays the one of the account that runs the setup. Without a password, in a silent install,
# OTheater is installed, the log says so and the setup ends with 25 (20 + 5, GetCustomSetupExitCode).
$AllUsersExe = Join-Path $AllUsersDir 'ot.exe'

function Remove-BootInstall([string] $LogName) {
  $removed = Invoke-Uninstall $LogName $AllUsersDir
  Check ($removed -eq 0) "unins000.exe exited with 0 (got $removed)"
  Check (-not (Test-Path $AllUsersExe)) 'ot.exe is gone from Program Files'
  Check (-not (Test-TaskExists)) "the Scheduled Task $TaskName is gone"
  Check (-not (Test-Path $AllUsersUninstallKey)) 'the uninstall entry for all users is gone'
  Check (-not (Test-Path 'HKLM:\Software\OTheater')) 'the registry key of OTheater in HKLM is gone'
  Check (-not (Test-Path 'HKLM:\Software\Classes\otheater')) 'the protocol otheater:// is gone from HKLM\Software\Classes'
  Check (-not (Test-Path (Join-Path $AllUsersDir 'desktop'))) 'the desktop app folder is gone from Program Files'
  Check (-not (Test-Path (Join-Path $AllUsersDir 'web'))) 'the web folder is gone from Program Files'
  Check (-not (Test-Path $AllUsersStartMenu)) 'the Start menu folder of all users is gone'
  Check (((Get-PathEntries 'Machine') -join ';') -eq $machinePathBefore) 'the PATH of the machine is what it was before'
}

Step 'For all users, boot service with no password: installs, says so in the log, ends with 25 (silent)'
$bootLog = Join-Path $LogDir 'setup-install-boot-nopassword.log'
Remove-Item Env:\OT_VAULT_PASSWORD -ErrorAction SilentlyContinue
$code = Invoke-Setup @('/ALLUSERS', '/SERVICE_MODE=boot', '/VAULT=encrypted-file', '/PREFETCH_ADAPTERS=0') 'setup-install-boot-nopassword.log'
Check ($code -eq 25) "setup /ALLUSERS /SERVICE_MODE=boot with no password exited with 25 (got $code)"
Check (Test-Path $AllUsersExe) 'OTheater stayed installed in Program Files (the exit code is only the signal)'
Check (Test-Path $AllUsersUninstallKey) 'the uninstall entry is in the registry of the machine'
Check ((Get-ItemProperty -Path 'HKLM:\Software\OTheater' -ErrorAction SilentlyContinue).InstallScope -eq 'all') 'HKLM\Software\OTheater says InstallScope = all'
Check ((Get-PathEntries 'Machine') -contains $AllUsersDir) 'the install folder is in the PATH of the machine'
Check (Test-Path (Join-Path $AllUsersDir 'desktop\otheater.exe')) 'the desktop app is in Program Files'
Check (Test-Path (Join-Path $AllUsersDir 'web\index.html') -PathType Leaf) 'the web interface is in Program Files'
Check (Test-Path 'HKLM:\Software\Classes\otheater\shell\open\command') 'the protocol otheater:// is registered for all users (HKLM)'
if (Test-Path 'HKLM:\Software\Classes\otheater\shell\open\command') {
  $allUsersApp = Join-Path $AllUsersDir 'desktop\otheater.exe'
  $allUsersCommand = (Get-ItemProperty -Path 'HKLM:\Software\Classes\otheater\shell\open\command').'(default)'
  Check ($allUsersCommand -eq "`"$allUsersApp`" `"%1`"") 'otheater:// (HKLM) opens the desktop app of Program Files with the address'
  Check ($null -ne (Get-ItemProperty -Path 'HKLM:\Software\Classes\otheater').'URL Protocol') 'the protocol key of HKLM has the URL Protocol value'
}
Check (Test-Path (Join-Path $AllUsersStartMenu 'OTheater.lnk') -PathType Leaf) 'the Start menu of all users has OTheater (the desktop app)'
if (Test-Path (Join-Path $AllUsersStartMenu 'OTheater.lnk')) {
  $allUsersShortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $AllUsersStartMenu 'OTheater.lnk'))
  Check ($allUsersShortcut.TargetPath -eq (Join-Path $AllUsersDir 'desktop\otheater.exe')) 'OTheater (all users) runs the desktop\otheater.exe of Program Files'
}
Check (-not (Test-Path $ProtocolKey)) 'and not for the user'
Check (-not ((Get-UserPathEntries) -contains $AllUsersDir)) 'and not in the PATH of the user'
Check (Test-TaskExists) "the service was registered anyway: the task $TaskName exists"
if (Test-Path $configPath) {
  Check ((Get-Content -Raw -Path $configPath) -match 'autostart:\s*boot') 'config.yaml (of this account) has service.autostart: boot'
}
Check ((Test-Path $bootLog) -and (Select-String -Path $bootLog -Pattern 'No vault password' -Quiet)) 'the log says there was no vault password'
Check (-not (Test-Path $VaultFile)) 'no encrypted vault was created without a password'
if (Test-Path $AllUsersExe) { Remove-BootInstall 'setup-uninstall-boot-nopassword.log' }

Step 'For all users, boot service with a password: creates and seals the vault, exits 0, no password in the log'
$bootLog = Join-Path $LogDir 'setup-install-boot.log'
$env:OT_VAULT_PASSWORD = $vaultSecret
try {
  $code = Invoke-Setup @('/ALLUSERS', '/SERVICE_MODE=boot', '/VAULT=encrypted-file', '/PREFETCH_ADAPTERS=0') 'setup-install-boot.log'
} finally {
  Remove-Item Env:\OT_VAULT_PASSWORD -ErrorAction SilentlyContinue
}
Check ($code -eq 0) "setup /ALLUSERS /SERVICE_MODE=boot with OT_VAULT_PASSWORD exited with 0 (got $code)"
Check (Test-TaskExists) "the task $TaskName exists"
$statusBoot = & $AllUsersExe service status --json | Out-String
Write-Host $statusBoot.Trim()
Check ($statusBoot -match '"installed":\s*true') 'ot service status says the service is installed'
Check (Test-Path $VaultFile -PathType Leaf) 'the install created vault.enc in the data folder of this account'
Test-LogWithoutSecret $bootLog 'ot vault init exited with 0'
Test-LogWithoutSecret $bootLog 'ot vault seal exited with 0'
if (Test-Path $AllUsersExe) { Remove-BootInstall 'setup-uninstall-boot.log' }
Check (Test-Path (Join-Path $DataDir 'marker.txt')) 'the data folder kept its files'
Remove-Item -LiteralPath $AllUsersDir -Force -Recurse -ErrorAction SilentlyContinue

# Do not leave anything on the runner when a check failed in the middle.
if ($failures.Count -gt 0) {
  if (Test-Path (Join-Path $InstallDir 'unins000.exe')) { Invoke-Uninstall 'setup-cleanup.log' | Out-Null }
  if (Test-Path (Join-Path $AllUsersDir 'unins000.exe')) { Invoke-Uninstall 'setup-cleanup-all.log' $AllUsersDir | Out-Null }
  Write-Host "`n$($failures.Count) check(s) failed:"
  $failures | ForEach-Object { Write-Host " - $_" }
  exit 1
}
Write-Host "`nAll checks passed."
# The step takes its result from $LASTEXITCODE, which still holds the last native command (a
# `schtasks /query` of the task that is gone returns 1): end with the result of the checks.
exit 0
