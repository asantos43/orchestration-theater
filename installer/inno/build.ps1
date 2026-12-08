# SPDX-License-Identifier: MPL-2.0
#requires -Version 5.1
<#
.SYNOPSIS
  Builds the setup.exe of OTheater for Windows (Phase 12, P23; N412) with Inno Setup.

.DESCRIPTION
  Runs the compiler of Inno Setup (ISCC.exe) over installer/inno/otheater.iss, with the single
  executable of P1 (dist/sea), the launcher of P2 (native/job-launcher) and the notices. It publishes
  nothing and signs nothing (N247): the setup.exe is a file in dist/setup.

  THE INNO SETUP THIS SCRIPT USES (N412; decision of the owner, 2026-12-01)
  - Version: 7.1.1 (series 7). Pinned below ($InnoVersion, with the URL, the size and the SHA-256 of
    its installer) and in .github/workflows/dist-setup.yml; tools/release/src/setup-sources.test.ts
    checks that the two agree. The runner of GitHub ships an Inno Setup of series 6, which is not used.
  - License [S: jrsoftware.org/files/is/license.txt and jrsoftware.org/isorder.php, read on
    2026-12-02; N412]: a permissive license in the style of zlib, with no EULA to accept and no fee
    (the site asks commercial users, without requiring it, to buy a license, and asks nothing of
    projects that are not commercial). It enters section 6.0 of the architecture as a named exception,
    only for the stub of the installer: the setup.exe carries that stub, so the notice of Inno Setup
    goes with the notices of win32-x64 (installer/inno/THIRD_PARTY_NOTICES.md).
  - Level D: a build tool. The setup.exe carries the stub of Inno Setup (the wizard and the uninstaller,
    Pascal Script included), and nothing else of it.
  - Installed only on the Windows runner of the CI, when this script is given -InstallInno: the
    installer of 7.1.1 is downloaded from the release of jrsoftware/issrc on GitHub, its size and
    SHA-256 are checked, and it is run silently, for the current user, into a folder of its own. Nothing
    of Inno Setup is downloaded on a Linux or macOS machine, and the script does not run there.

  THE VERSION
  The version comes from tools/release/release.config.json (`versionOverride`, the one P1 embeds in
  the executable) and, when it is null, from packages/daemon/package.json, as P1 does. The version of
  the file (VersionInfoVersion) is major.minor.build (each up to 65535); the pre-release tag of a
  semver goes only to AppVersion, to the file name and to the registry.

.PARAMETER Exe
  The single executable (Node SEA) of the win32-x64 target. Default: dist/sea/win32-x64/otheater.exe.
  It is installed as ot.exe. [proposta]
.PARAMETER Launcher
  ot-job-launcher.exe. Default: native/job-launcher/target/release/ot-job-launcher.exe.
.PARAMETER ServiceHost
  ot-service-host.exe, the host of the real Windows service (P23c, N413). Default:
  native/windows-service-host/target/release/ot-service-host.exe. [proposta]
.PARAMETER NoticesFile
  The third-party notices of the package (installed as THIRD_PARTY_NOTICES.md). Default: the
  THIRD_PARTY_NOTICES.md of the repository; the release passes THIRD_PARTY_NOTICES-win32-x64.md.
.PARAMETER LauncherNoticesFile
  The notices of the launcher. Default: native/job-launcher/THIRD_PARTY_NOTICES.md. An empty string
  leaves it out (for when the notices of the platform already cover the launcher).
.PARAMETER DesktopDir
  The app folder of the desktop app (Phase 13, P7): the output of packages/desktop/scripts/package.mjs
  for win32-x64. Default: packages/desktop/out/OTheater-win32-x64. It goes in <install>\desktop as the
  optional component "desktop" (checked by default) of the setup, with the protocol otheater:// and a
  Start menu shortcut. The folder has to exist: a setup with no app is asked for with -NoDesktop.
.PARAMETER DesktopNoticesFile
  The notices of the desktop app (Electron and Chromium). Default: packages/desktop/THIRD_PARTY_NOTICES.md.
.PARAMETER NoDesktop
  Builds the setup without the desktop app (the component is not there). [proposta]
.PARAMETER WebDir
  The web interface (Phase 13, P7b; N463) as `otheater-release web` unpacks it. Default:
  dist/sea/win32-x64/web. It goes in <install>\web, beside ot.exe, where the daemon looks for it and the
  updater swaps it. It is not optional: the folder has to have an index.html. [proposta]
.PARAMETER LicenseFile
  The license of the product. Default: LICENSE.
.PARAMETER ConfigFile
  Default: tools/release/release.config.json.
.PARAMETER Version
  A semver that replaces the one of the config and of the package (for a test).
.PARAMETER OutDir
  Default: dist/setup. The file is OTheater-<semver>-win32-x64-setup.exe.
.PARAMETER Iscc
  The path of ISCC.exe. Default: the folder where -InstallInno puts it, then the PATH.
.PARAMETER InstallInno
  Downloads and installs the pinned Inno Setup when ISCC.exe of that version is not there.
.PARAMETER PrintVersionOnly
  Prints the derived versions as JSON and exits, without Inno Setup. For checking the derivation.
#>
[CmdletBinding()]
param(
  [string] $Exe,
  [string] $Launcher,
  [string] $ServiceHost,
  [string] $NoticesFile,
  [string] $LauncherNoticesFile,
  [string] $LicenseFile,
  [string] $WebDir,
  [string] $DesktopDir,
  [string] $DesktopNoticesFile,
  [switch] $NoDesktop,
  [string] $ConfigFile,
  [string] $Version,
  [string] $OutDir,
  [string] $Iscc,
  [switch] $InstallInno,
  [switch] $PrintVersionOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# The one Inno Setup this script builds with. Keep it equal to the one of .github/workflows/dist-setup.yml.
$InnoVersion = '7.1.1'
$InnoUrl = 'https://github.com/jrsoftware/issrc/releases/download/is-7_1_1/innosetup-7.1.1-x64.exe'
$InnoSize = 14336568
$InnoSha256 = '8a5a6711c3766a6e5fb74f280ba0e3551e719ce94538d901fdbd1f8f9920b3f0'

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Target = 'win32-x64'

function Resolve-Input([string] $Value, [string] $Default) {
  $path = if ([string]::IsNullOrEmpty($Value)) { Join-Path $Root $Default } else { $Value }
  return $path
}

if (-not $PSBoundParameters.ContainsKey('LauncherNoticesFile')) {
  $LauncherNoticesFile = Join-Path $Root 'native\job-launcher\THIRD_PARTY_NOTICES.md'
}
$Exe = Resolve-Input $Exe "dist\sea\$Target\otheater.exe"
$Launcher = Resolve-Input $Launcher 'native\job-launcher\target\release\ot-job-launcher.exe'
$ServiceHost = Resolve-Input $ServiceHost 'native\windows-service-host\target\release\ot-service-host.exe'
$NoticesFile = Resolve-Input $NoticesFile 'THIRD_PARTY_NOTICES.md'
$LicenseFile = Resolve-Input $LicenseFile 'LICENSE'
$ConfigFile = Resolve-Input $ConfigFile 'tools\release\release.config.json'
$WebDir = Resolve-Input $WebDir "dist\sea\$Target\web"
$DesktopDir = Resolve-Input $DesktopDir 'packages\desktop\out\OTheater-win32-x64'
$DesktopNoticesFile = Resolve-Input $DesktopNoticesFile 'packages\desktop\THIRD_PARTY_NOTICES.md'
$OutDir = Resolve-Input $OutDir 'dist\setup'

# The semver of the build: the argument, else versionOverride, else the version of the daemon package.
function Get-SemVer {
  if (-not [string]::IsNullOrEmpty($Version)) { return $Version }
  $config = Get-Content -Raw -Path $ConfigFile | ConvertFrom-Json
  $override = $config.PSObject.Properties['versionOverride']
  if ($null -ne $override -and $null -ne $override.Value -and $override.Value -ne '') {
    return [string] $override.Value
  }
  $manifest = Get-Content -Raw -Path (Join-Path $Root 'packages\daemon\package.json') | ConvertFrom-Json
  return [string] $manifest.version
}

# The pattern of tools/release/src/config.ts (VERSION_PATTERN).
$SemVer = Get-SemVer
$match = [regex]::Match($SemVer, '^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$')
if (-not $match.Success) { throw "Version '$SemVer' is not a semver (1.2.3, 1.2.3-rc.1)" }
$major = [int64] $match.Groups[1].Value
$minor = [int64] $match.Groups[2].Value
$build = [int64] $match.Groups[3].Value
if ($major -gt 65535 -or $minor -gt 65535 -or $build -gt 65535) {
  throw "Version '$SemVer' does not fit the version of a Windows file (each part up to 65535)"
}
$FileVersion = "$major.$minor.$build"
# The file name carries the semver without the build metadata (a '+' is awkward in a file name).
$FileSemVer = ($SemVer -split '\+')[0]
$SetupBase = "OTheater-$FileSemVer-$Target-setup"
$SetupName = "$SetupBase.exe"

if ($PrintVersionOnly) {
  [ordered]@{ semver = $SemVer; fileVersion = $FileVersion; file = $SetupName } | ConvertTo-Json -Compress
  return
}

# Where -InstallInno puts Inno Setup: a folder of its own, for the current user.
$InnoDir = Join-Path $env:LOCALAPPDATA "Programs\Inno Setup $InnoVersion"

# A version a file or a registry says, or $null when it says none (empty or 0.0.0.0).
function Get-RealVersion($Value) {
  if ($null -eq $Value) { return $null }
  $text = ([string] $Value).Trim()
  if ($text -match '^(\d+\.\d+\.\d+)' -and $text -notmatch '^0(\.0)*$') { return $Matches[1] }
  return $null
}

# The version of an ISCC.exe. The ISCC.exe of Inno Setup 7.1.1 says 0.0.0.0 in its version
# resource (seen on the windows-latest runner, 2026-12-02), so the sources are tried in order, and
# what each said goes to the log: the ProductVersion and the FileVersion of ISCC.exe and of
# ISCmplr.dll, the uninstall entry of Inno Setup whose folder is that of ISCC.exe, and the first
# line ISCC prints. In the folder of -InstallInno, which carries the version in its name and only
# Install-Inno writes (after it checks the SHA-256), that version is the last resort.
function Get-IsccVersion([string] $Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
  $dir = Split-Path -Parent (Resolve-Path -LiteralPath $Path).Path
  $seen = [System.Collections.Generic.List[string]]::new()
  foreach ($file in @($Path, (Join-Path $dir 'ISCmplr.dll'))) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { continue }
    $info = (Get-Item -LiteralPath $file).VersionInfo
    foreach ($value in @($info.ProductVersion, $info.FileVersion)) {
      $seen.Add("$(Split-Path -Leaf $file): '$value'")
      $version = Get-RealVersion $value
      if ($null -ne $version) { return $version }
    }
  }
  $keys = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($entry in (Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue)) {
    $location = $entry.PSObject.Properties['InstallLocation']
    $display = $entry.PSObject.Properties['DisplayVersion']
    if ($null -eq $location -or $null -eq $display -or [string]::IsNullOrEmpty($location.Value)) { continue }
    if ($location.Value.TrimEnd('\') -ne $dir.TrimEnd('\')) { continue }
    $seen.Add("uninstall entry: '$($display.Value)'")
    $version = Get-RealVersion $display.Value
    if ($null -ne $version) { return $version }
  }
  $banner = (& $Path '/?' *>&1 | Out-String)
  $first = ($banner -split "`r?`n" | Where-Object { $_.Trim() -ne '' } | Select-Object -First 1)
  $seen.Add("ISCC /?: '$first'")
  if ($banner -match 'Inno Setup (\d+\.\d+\.\d+)') { return $Matches[1] }
  Write-Host "The version of $Path was not found in: $($seen -join '; ')"
  $own = Join-Path $InnoDir 'ISCC.exe'
  if ((Test-Path -LiteralPath $own -PathType Leaf) -and
      ((Resolve-Path -LiteralPath $own).Path -eq (Resolve-Path -LiteralPath $Path).Path)) {
    Write-Host "It is the ISCC.exe of -InstallInno, in the folder of Inno Setup $InnoVersion"
    return $InnoVersion
  }
  return '0.0.0.0'
}

function Find-Iscc {
  if (-not [string]::IsNullOrEmpty($Iscc)) { return $Iscc }
  $own = Join-Path $InnoDir 'ISCC.exe'
  if (Test-Path -LiteralPath $own -PathType Leaf) { return $own }
  $command = Get-Command ISCC.exe -ErrorAction SilentlyContinue
  if ($null -ne $command) { return $command.Source }
  return $null
}

function Install-Inno {
  $work = Join-Path ([System.IO.Path]::GetTempPath()) "otheater-inno-$InnoVersion"
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  $installer = Join-Path $work "innosetup-$InnoVersion-x64.exe"
  Write-Host "Downloading Inno Setup $InnoVersion from $InnoUrl"
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -Uri $InnoUrl -OutFile $installer -UseBasicParsing
  $size = (Get-Item -LiteralPath $installer).Length
  if ($size -ne $InnoSize) { throw "The installer of Inno Setup has $size bytes, and $InnoSize were expected" }
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $installer).Hash.ToLowerInvariant()
  if ($hash -ne $InnoSha256) { throw "The SHA-256 of the installer of Inno Setup is $hash, and $InnoSha256 was expected" }
  $log = Join-Path $work 'install.log'
  $arguments = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', '/CURRENTUSER',
    "/DIR=`"$InnoDir`"", '/NOICONS', "/LOG=`"$log`"")
  $process = Start-Process -FilePath $installer -ArgumentList $arguments -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "The installer of Inno Setup ended with $($process.ExitCode) (log: $log)" }
}

$isccPath = Find-Iscc
$installed = if ($null -eq $isccPath) { $null } else { Get-IsccVersion $isccPath }
if (($null -eq $installed -or -not $installed.StartsWith($InnoVersion)) -and $InstallInno) {
  Install-Inno
  $isccPath = Join-Path $InnoDir 'ISCC.exe'
  $installed = Get-IsccVersion $isccPath
}
if ($null -eq $installed) {
  throw "ISCC.exe (Inno Setup $InnoVersion) was not found. Run this script with -InstallInno, or pass -Iscc."
}
if (-not $installed.StartsWith($InnoVersion)) {
  throw "ISCC.exe $installed was found at $isccPath, and this script is pinned to $InnoVersion (run it with -InstallInno)"
}

$required = @{ Exe = $Exe; Launcher = $Launcher; ServiceHost = $ServiceHost; NoticesFile = $NoticesFile; LicenseFile = $LicenseFile }
foreach ($name in $required.Keys) {
  if (-not (Test-Path -LiteralPath $required[$name] -PathType Leaf)) {
    throw "$name not found: $($required[$name])"
  }
}
$withLauncherNotices = -not [string]::IsNullOrEmpty($LauncherNoticesFile)
if ($withLauncherNotices -and -not (Test-Path -LiteralPath $LauncherNoticesFile -PathType Leaf)) {
  throw "LauncherNoticesFile not found: $LauncherNoticesFile"
}

# The web interface: a setup with no web would install a daemon that answers the browser with a notice.
if (-not (Test-Path -LiteralPath (Join-Path $WebDir 'index.html') -PathType Leaf)) {
  throw "WebDir has no index.html: $WebDir (run: node tools/release/dist/cli.js web --target $Target --out dist/sea)"
}

if (-not $NoDesktop) {
  # The executable and the licenses of Electron and Chromium: a folder without them is no app to ship.
  foreach ($name in 'otheater.exe', 'LICENSE', 'LICENSES.chromium.html') {
    if (-not (Test-Path -LiteralPath (Join-Path $DesktopDir $name) -PathType Leaf)) {
      throw "DesktopDir has no ${name}: $DesktopDir (build the app with packages/desktop/scripts/package.mjs, or pass -NoDesktop)"
    }
  }
  if (-not (Test-Path -LiteralPath $DesktopNoticesFile -PathType Leaf)) {
    throw "DesktopNoticesFile not found: $DesktopNoticesFile"
  }
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutPath = (Resolve-Path $OutDir).Path
$Setup = Join-Path $OutPath $SetupName

function Get-FullPath([string] $Path) { return (Resolve-Path -LiteralPath $Path).Path }

$isccArgs = @(
  '/Q',
  "/O$OutPath",
  "/F$SetupBase",
  "/DVersion=$FileVersion",
  "/DSemVer=$SemVer",
  "/DOtExe=$(Get-FullPath $Exe)",
  "/DJobLauncher=$(Get-FullPath $Launcher)",
  "/DServiceHost=$(Get-FullPath $ServiceHost)",
  "/DLicense=$(Get-FullPath $LicenseFile)",
  "/DNotices=$(Get-FullPath $NoticesFile)",
  "/DWebDir=$(Get-FullPath $WebDir)"
)
if (-not $NoDesktop) {
  $isccArgs += "/DDesktopDir=$(Get-FullPath $DesktopDir)"
  $isccArgs += "/DDesktopNotices=$(Get-FullPath $DesktopNoticesFile)"
}
if ($withLauncherNotices) { $isccArgs += "/DLauncherNotices=$(Get-FullPath $LauncherNoticesFile)" }
$isccArgs += (Join-Path $PSScriptRoot 'otheater.iss')

Write-Host "ISCC $installed, file version $FileVersion (semver $SemVer) -> $Setup"
& $isccPath @isccArgs
if ($LASTEXITCODE -ne 0) { throw "ISCC failed (exit $LASTEXITCODE)" }

$hash = (Get-FileHash -Algorithm SHA256 -Path $Setup).Hash.ToLowerInvariant()
$size = (Get-Item $Setup).Length
Write-Host "$SetupName  $size bytes  sha256 $hash"
if ($env:GITHUB_OUTPUT) {
  "setup=$Setup" | Out-File -FilePath $env:GITHUB_OUTPUT -Append -Encoding utf8
  "semver=$SemVer" | Out-File -FilePath $env:GITHUB_OUTPUT -Append -Encoding utf8
}
