# SPDX-License-Identifier: MPL-2.0
#requires -Version 5.1
<#
.SYNOPSIS
  The acceptance of the .msi (Phase 10, P4): installs, checks, uninstalls, checks again.

.DESCRIPTION
  Meant for a disposable Windows machine (the runner of .github/workflows/dist-msi.yml). It really
  installs the package for the current user, creates the real Scheduled Task `otheater-daemon` and
  removes both at the end (twice more for the service with no login, SERVICE_MODE=boot: the service
  id and the data folder are fixed in the package, so the runner has to be the disposable one); it refuses to run without CI=true (or -Force), and never on a machine where
  OTheater is already installed. The data folder (%LOCALAPPDATA%\OTheater) is given a marker file
  before the uninstall and has to keep it.

.PARAMETER Msi
  The package to test.
.PARAMETER SemVer
  The version `ot --version` has to print.
.PARAMETER Force
  Runs outside CI (a Windows virtual machine of yours).
.PARAMETER MsiTimeoutMinutes
  How long one msiexec may run before the test stops it and prints the end of its log (default 10;
  a normal install or removal takes under a minute). [proposta]
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $Msi,
  [Parameter(Mandatory = $true)] [string] $SemVer,
  [switch] $Force,
  [ValidateRange(1, 120)] [int] $MsiTimeoutMinutes = 10
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($env:CI -ne 'true' -and -not $Force) {
  throw 'This installs a real package and a real Scheduled Task: run it on a CI runner (CI=true) or pass -Force on a disposable machine.'
}

$TaskName = 'otheater-daemon'
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\OTheater'
$DataDir = Join-Path $env:LOCALAPPDATA 'OTheater'
$Msi = (Resolve-Path $Msi).Path
$LogDir = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$failures = New-Object System.Collections.Generic.List[string]

function Step([string] $Name) { Write-Host "`n=== $Name" }
function Check([bool] $Condition, [string] $Message) {
  if ($Condition) { Write-Host "ok   $Message" }
  else { Write-Host "FAIL $Message"; $script:failures.Add($Message) }
}

function Write-OtProcesses {
  # The processes of the package (ot.exe and the launcher) with their command lines: what holds a file.
  $found = @(Get-CimInstance Win32_Process -Filter "Name = 'ot.exe' OR Name = 'ot-job-launcher.exe'" -ErrorAction SilentlyContinue)
  if ($found.Count -eq 0) { Write-Host 'no ot.exe or ot-job-launcher.exe is running'; return }
  foreach ($p in $found) { Write-Host "running: pid $($p.ProcessId) parent $($p.ParentProcessId) $($p.CommandLine)" }
}

function Invoke-Msi([string[]] $Arguments, [string] $LogName) {
  $log = Join-Path $LogDir $LogName
  # /norestart, as in the probes of dist-msi.yml: with /qn alone, a removal that finds a file in use
  # reboots the machine by itself, and the runner is lost with its log (the runs of 2026-11-30 after
  # #500 hung this way until the job limit [N]). Now it ends with 3010 or 1641 and the test says so.
  $process = Start-Process -FilePath 'msiexec.exe' -ArgumentList ($Arguments + @('/qn', '/norestart', '/l*v', "`"$log`"")) -PassThru
  # Read the handle now, or ExitCode stays empty once the process has ended.
  $null = $process.Handle
  # A bounded wait (the run of 2026-11-25 hung here until the runner was lost, with no log): on a
  # timeout the end of the msiexec log says which action was running.
  if (-not $process.WaitForExit($MsiTimeoutMinutes * 60 * 1000)) {
    Write-Host "::error::msiexec $($Arguments[0]) did not end in $MsiTimeoutMinutes minute(s); the end of the log:"
    if (Test-Path $log) { Get-Content $log -Tail 120 | ForEach-Object { Write-Host $_ } }
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    return -1
  }
  if ($process.ExitCode -ne 0) {
    if ($process.ExitCode -in 3010, 1641) {
      # A reboot was asked for: something held a file of the package (the daemon still running?).
      Write-Host "::error::msiexec $($Arguments[0]) asked for a reboot ($($process.ExitCode)): a file was in use."
      Write-OtProcesses
      if (Test-Path $log) {
        Select-String -Path $log -Pattern 'in use|RESTART MANAGER|reboot|FilesInUse' |
          Select-Object -Last 40 | ForEach-Object { Write-Host $_.Line }
      }
    }
    Write-Host "msiexec exited with $($process.ExitCode); the end of the log:"
    if (Test-Path $log) { Get-Content $log -Tail 80 | ForEach-Object { Write-Host $_ } }
  }
  return $process.ExitCode
}

function Test-TaskExists {
  & schtasks.exe /Query /TN $TaskName *> $null
  return ($LASTEXITCODE -eq 0)
}

function Get-UserPathEntries {
  $path = [Environment]::GetEnvironmentVariable('Path', 'User')
  if ([string]::IsNullOrEmpty($path)) { return @() }
  return @($path -split ';' | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') })
}

Step 'Before: a clean machine'
Check (-not (Test-Path $InstallDir)) "no $InstallDir yet"
Check (-not (Test-TaskExists)) "no task $TaskName yet"
if ($failures.Count -gt 0) { throw 'The machine is not clean: not installing over it.' }
$pathBefore = (Get-UserPathEntries) -join ';'

Step 'An unknown PREFETCH_ADAPTERS stops the install before anything is done (N324)'
# The launch condition refuses it: msiexec ends with 1603 (fatal error) and installs nothing.
$code = Invoke-Msi @('/i', "`"$Msi`"", 'PREFETCH_ADAPTERS=gemini') 'msi-install-refused.log'
Check ($code -eq 1603) "msiexec /i PREFETCH_ADAPTERS=gemini exited with 1603 (got $code)"
Check (-not (Test-Path $InstallDir)) "still no $InstallDir"
Check (-not (Test-TaskExists)) "still no task $TaskName"
if ($failures.Count -gt 0) { throw 'The refused install left something behind: not installing over it.' }

Step 'An unknown SERVICE_MODE stops the install before anything is done (Phase 10b, P5)'
$code = Invoke-Msi @('/i', "`"$Msi`"", 'SERVICE_MODE=weekly') 'msi-install-refused-mode.log'
Check ($code -eq 1603) "msiexec /i SERVICE_MODE=weekly exited with 1603 (got $code)"
Check (-not (Test-Path $InstallDir)) "still no $InstallDir"
Check (-not (Test-TaskExists)) "still no task $TaskName"
if ($failures.Count -gt 0) { throw 'The refused install left something behind: not installing over it.' }

Step 'Install: msiexec /i /qn VAULT=encrypted-file PREFETCH_ADAPTERS=0'
# The choices of the page of options (N322) as properties: the vault is written by `ot vault use`, and
# the adapters are not downloaded (no npm registry in a test).
$code = Invoke-Msi @('/i', "`"$Msi`"", 'VAULT=encrypted-file', 'PREFETCH_ADAPTERS=0') 'msi-install.log'
Check ($code -eq 0) "msiexec /i exited with 0 (got $code)"
foreach ($file in 'ot.exe', 'ot-job-launcher.exe', 'LICENSE', 'THIRD_PARTY_NOTICES.md') {
  Check (Test-Path (Join-Path $InstallDir $file) -PathType Leaf) "installed $file"
}
Check ((Get-UserPathEntries) -contains $InstallDir) 'the install folder is in the PATH of the user'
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
Check (Test-Path $configPath -PathType Leaf) 'the install wrote config.yaml (VAULT=encrypted-file)'
if (Test-Path $configPath) {
  $configText = Get-Content -Raw -Path $configPath
  Check ($configText -match 'vault:\s*encrypted-file') 'config.yaml has adapters.vault: encrypted-file'
}
$vaultJson = & (Join-Path $InstallDir 'ot.exe') vault status --json | Out-String
Write-Host $vaultJson.Trim()
Check ($vaultJson -match '"vault":\s*"encrypted-file"') 'ot vault status says encrypted-file'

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

Step 'What an update leaves beside ot.exe (N303): the uninstall has to take it away too'
# The names the applier gives them (packages/daemon/src/updates/apply/layout.ts, journal.ts, trust.ts,
# main.ts): the journal and the temporary one of a writer that was killed, the log, the copy of the old
# executable, and the staged executable with its two proofs. Made by hand: nothing here runs an update.
New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir 'previous'), (Join-Path $InstallDir 'staging') | Out-Null
$updateLeftovers = @(
  'update-state.json', 'update-state.json.4242.tmp', 'update-apply.log',
  'previous\ot.exe', 'staging\ot.exe', 'staging\manifest.json', 'staging\manifest.json.sig'
)
foreach ($name in $updateLeftovers) { Set-Content -Path (Join-Path $InstallDir $name) -Value 'left by an update' }
Check (@($updateLeftovers | Where-Object { Test-Path (Join-Path $InstallDir $_) }).Count -eq $updateLeftovers.Count) 'the leftovers of an update are in place'
# A file that is not the OTheater's (decided by the owner on 2026-11-24): the uninstall must keep it, and
# with it the folder, since Windows Installer only removes a folder that is empty. Removed at the end.
$stranger = Join-Path $InstallDir 'not-ours.txt'
Set-Content -Path $stranger -Value 'a file of someone else'
Check (Test-Path $stranger) 'a file that is not the OTheater''s is in the install folder'

Step 'Uninstall: msiexec /x /qn'
# Stop the daemon first and wait for the installed ot.exe to end (60 s at most), so that the removal
# finds no file in use and the runner is not restarted. Only the processes that run the installed
# executable are looked at: a process of the same name from another path is not the test's.
$installedExe = Join-Path $InstallDir 'ot.exe'
Write-Host 'stopping the service before the removal: ot service stop'
& $installedExe service stop 2>&1 | ForEach-Object { Write-Host "  $_" }
$alive = @()
for ($i = 0; $i -lt 60; $i++) {
  $alive = @(Get-Process -Name 'ot' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $installedExe })
  if ($alive.Count -eq 0) { break }
  Start-Sleep -Seconds 1
}
if ($alive.Count -eq 0) { Write-Host "ok   no installed ot.exe is alive (waited $i s)" }
else { Write-Host "::warning::the installed ot.exe was still alive after 60 s (pid $(($alive | ForEach-Object { $_.Id }) -join ', ')); the removal goes on and may find it in use" }
Write-OtProcesses
# REBOOT=ReallySuppress and MSIRESTARTMANAGERCONTROL=Disable: the removal never restarts the machine
# nor asks the Restart Manager to close applications (what lost the runner in the runs of 2026-11-30 [N]).
$code = Invoke-Msi @('/x', "`"$Msi`"", 'REBOOT=ReallySuppress', 'MSIRESTARTMANAGERCONTROL=Disable') 'msi-uninstall.log'
Write-OtProcesses
Check ($code -eq 0) "msiexec /x exited with 0 (got $code)"
Check (-not (Test-Path (Join-Path $InstallDir 'ot.exe'))) 'ot.exe is gone'
Check (-not (Test-Path (Join-Path $InstallDir 'ot-job-launcher.exe'))) 'ot-job-launcher.exe is gone'
Check (Test-Path $stranger) 'the file that is not the OTheater''s stayed'
Check (Test-Path $InstallDir) 'the install folder stayed, with that file in it'
Check (-not (Test-Path (Join-Path $InstallDir 'previous'))) 'the empty previous folder is gone'
Check (-not (Test-Path (Join-Path $InstallDir 'staging'))) 'the empty staging folder is gone'
foreach ($name in $updateLeftovers) { Check (-not (Test-Path (Join-Path $InstallDir $name))) "$name (left by an update) is gone" }
Check (-not (Test-TaskExists)) "the Scheduled Task $TaskName is gone"
Check (-not ((Get-UserPathEntries) -contains $InstallDir)) 'the install folder left the PATH of the user'
Check (((Get-UserPathEntries) -join ';') -eq $pathBefore) 'the PATH of the user is what it was before'
Check (Test-Path (Join-Path $DataDir 'marker.txt')) 'the data folder kept its files'

# What the stranger case made: the file and then the folder it kept (the MSI no longer owns it).
Remove-Item -LiteralPath $stranger -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $InstallDir -Force -ErrorAction SilentlyContinue
Check (-not (Test-Path $InstallDir)) 'the install folder is gone once the stranger file is removed'

# The service with no login (Phase 10b, P5; docs/22; [proposta]). SERVICE_MODE=boot writes
# service.autostart: boot, seals the password of the vault (VAULT_PASSWORD, a test value made here) and
# registers the boot task, with the elevation of `ot` (the runner is an administrator). The package
# fixes the service id and the data folder, so this runs on the disposable runner only (like the rest
# of this script). Without a password, in /qn, the package is installed, the log says so and msiexec
# ends with 1603 (OtServiceInstallBootExit) [N: the behavior of the script and of the code after
# InstallFinalize is only known by this run].
$bootSecret = 'otheater-test-boot-password'

function Remove-BootInstall([string] $LogName) {
  $removed = Invoke-Msi @('/x', "`"$Msi`"", 'REBOOT=ReallySuppress', 'MSIRESTARTMANAGERCONTROL=Disable') $LogName
  Check ($removed -eq 0) "msiexec /x exited with 0 (got $removed)"
  Check (-not (Test-Path (Join-Path $InstallDir 'ot.exe'))) 'ot.exe is gone'
  Check (-not (Test-TaskExists)) "the Scheduled Task $TaskName is gone"
}

Step 'Boot service with no password: installs, says so in the log, ends with 1603 (/qn)'
$bootLog = Join-Path $LogDir 'msi-install-boot-nopassword.log'
$code = Invoke-Msi @('/i', "`"$Msi`"", 'SERVICE_MODE=boot', 'VAULT=encrypted-file', 'PREFETCH_ADAPTERS=0') 'msi-install-boot-nopassword.log'
Check ($code -eq 1603) "msiexec /i SERVICE_MODE=boot with no VAULT_PASSWORD exited with 1603 (got $code)"
Check (Test-Path (Join-Path $InstallDir 'ot.exe')) 'the package stayed installed (the exit code is only the signal)'
Check (Test-TaskExists) "the service was registered anyway: the task $TaskName exists"
if (Test-Path $configPath) {
  Check ((Get-Content -Raw -Path $configPath) -match 'autostart:\s*boot') 'config.yaml has service.autostart: boot'
}
if ((Test-Path $bootLog) -and (Select-String -Path $bootLog -Pattern 'no vault password' -Quiet)) { Write-Host 'ok   the log says there was no vault password' }
else { Write-Host '::warning::the log of the boot install without a password does not carry the warning (Session.Message)' }
if (Test-Path (Join-Path $InstallDir 'ot.exe')) { Remove-BootInstall 'msi-uninstall-boot-nopassword.log' }

Step 'Boot service with a password: exits 0, the password is nowhere in the log'
$bootLog = Join-Path $LogDir 'msi-install-boot.log'
$code = Invoke-Msi @('/i', "`"$Msi`"", 'SERVICE_MODE=boot', 'VAULT=encrypted-file', 'PREFETCH_ADAPTERS=0', "VAULT_PASSWORD=$bootSecret") 'msi-install-boot.log'
Check ($code -eq 0) "msiexec /i SERVICE_MODE=boot VAULT_PASSWORD=... exited with 0 (got $code)"
Check (Test-TaskExists) "the task $TaskName exists"
$statusBoot = & (Join-Path $InstallDir 'ot.exe') service status --json | Out-String
Write-Host $statusBoot.Trim()
Check ($statusBoot -match '"installed":\s*true') 'ot service status says the service is installed'
Check (-not (Test-Path $bootLog) -or -not (Select-String -Path $bootLog -SimpleMatch $bootSecret -Quiet)) 'the verbose log of the install has no trace of the password'
if (Test-Path (Join-Path $InstallDir 'ot.exe')) { Remove-BootInstall 'msi-uninstall-boot.log' }
Check (Test-Path (Join-Path $DataDir 'marker.txt')) 'the data folder kept its files'
Remove-Item -LiteralPath $InstallDir -Force -Recurse -ErrorAction SilentlyContinue

# Do not leave anything on the runner when a check failed in the middle.
if ($failures.Count -gt 0) {
  if (Test-Path (Join-Path $InstallDir 'ot.exe')) { Invoke-Msi @('/x', "`"$Msi`"") 'msi-cleanup.log' | Out-Null }
  Write-Host "`n$($failures.Count) check(s) failed:"
  $failures | ForEach-Object { Write-Host " - $_" }
  exit 1
}
Write-Host "`nAll checks passed."
# The step takes its result from $LASTEXITCODE, which still holds the last native command (a
# `schtasks /query` of the task that is gone returns 1): end with the result of the checks.
exit 0
