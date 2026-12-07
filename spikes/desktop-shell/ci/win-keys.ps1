# SPDX-License-Identifier: MPL-2.0
# Spike descartavel (Fase 13, P1): manda uma combinacao de teclas ao Windows (keybd_event), depois de
# trazer a janela do processo para a frente. Uso: win-keys.ps1 -Keys "ctrl+alt+k" [-ProcessId 123]
param([string]$Keys, [int]$ProcessId = 0)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SpikeKeys {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint from, uint to, bool attach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool alt);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
}
"@
if ($ProcessId -gt 0) {
  $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) {
    $h = $p.MainWindowHandle
    [SpikeKeys]::ShowWindow($h, 5) | Out-Null
    # The foreground lock refuses SetForegroundWindow from a background process: attach to the input
    # thread of the current foreground window first (no Alt tap, it would open the menu of the target).
    $fg = [SpikeKeys]::GetForegroundWindow()
    $fgPid = [uint32]0
    $fgThread = [SpikeKeys]::GetWindowThreadProcessId($fg, [ref]$fgPid)
    $me = [SpikeKeys]::GetCurrentThreadId()
    if ($fgThread -ne 0 -and $fgThread -ne $me) { [SpikeKeys]::AttachThreadInput($me, $fgThread, $true) | Out-Null }
    [SpikeKeys]::BringWindowToTop($h) | Out-Null
    [SpikeKeys]::SetForegroundWindow($h) | Out-Null
    [SpikeKeys]::SwitchToThisWindow($h, $true)
    if ($fgThread -ne 0 -and $fgThread -ne $me) { [SpikeKeys]::AttachThreadInput($me, $fgThread, $false) | Out-Null }
    Start-Sleep -Milliseconds 400
    $now = [SpikeKeys]::GetForegroundWindow()
    Write-Output ("foreground=" + ($now -eq $h).ToString().ToLower())
  } else {
    Write-Output "foreground=no-window"
  }
}
$map = @{ ctrl = 0x11; alt = 0x12; shift = 0x10; tab = 0x09; win = 0x5B }
$codes = @()
foreach ($part in $Keys.ToLower().Split('+')) {
  if ($map.ContainsKey($part)) { $codes += [byte]$map[$part] }
  elseif ($part.Length -eq 1) { $codes += [byte][char]$part.ToUpper() }
  else { throw "unknown key: $part" }
}
foreach ($c in $codes) { [SpikeKeys]::keybd_event($c, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
[array]::Reverse($codes)
foreach ($c in $codes) { [SpikeKeys]::keybd_event($c, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
