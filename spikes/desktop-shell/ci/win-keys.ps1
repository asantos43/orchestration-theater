# SPDX-License-Identifier: MPL-2.0
# Spike descartavel (Fase 13, P1): manda uma combinacao de teclas ao Windows (keybd_event, com o codigo de
# varredura), depois de trazer a janela do processo para a frente. Uso: win-keys.ps1 -Keys "ctrl+alt+k" [-ProcessId 123]
# Imprime "foreground=true|false|no-window" e "window=..." (diagnostico: titulo, visivel, minimizada).
param([string]$Keys, [int]$ProcessId = 0)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class SpikeKeys {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint from, uint to, bool attach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool alt);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  public static string Rect(IntPtr h) { RECT r; GetWindowRect(h, out r); return r.L + "," + r.T + " " + (r.R - r.L) + "x" + (r.B - r.T); }
  // A click in the middle of the window, so the web contents (not only the frame) has the keyboard focus.
  public static void ClickCenter(IntPtr h) {
    RECT r; GetWindowRect(h, out r);
    SetCursorPos((r.L + r.R) / 2, (r.T + r.B) / 2);
    mouse_event(2, 0, 0, 0, UIntPtr.Zero); mouse_event(4, 0, 0, 0, UIntPtr.Zero);
  }
  // The visible top-level windows of a process, the biggest title first (a tray helper has no title).
  public static List<IntPtr> WindowsOf(uint pid) {
    var found = new List<IntPtr>();
    EnumWindows((h, l) => {
      uint owner; GetWindowThreadProcessId(h, out owner);
      if (owner == pid && IsWindowVisible(h)) found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Title(IntPtr h) { var s = new StringBuilder(256); GetWindowText(h, s, 256); return s.ToString(); }
}
"@
if ($ProcessId -gt 0) {
  $handles = [SpikeKeys]::WindowsOf([uint32]$ProcessId)
  $h = [IntPtr]::Zero
  foreach ($candidate in $handles) { if ([SpikeKeys]::Title($candidate).Length -gt 0) { $h = $candidate; break } }
  if ($h -ne [IntPtr]::Zero) {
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
    $rect = [SpikeKeys]::Rect($h)
    $visibleBeforeClick = [SpikeKeys]::IsWindowVisible($h)
    [SpikeKeys]::ClickCenter($h)
    Start-Sleep -Milliseconds 300
    $now = [SpikeKeys]::GetForegroundWindow()
    Write-Output ("foreground=" + ($now -eq $h).ToString().ToLower())
    Write-Output ("window=title:'" + [SpikeKeys]::Title($h) + "' visible:" + [SpikeKeys]::IsWindowVisible($h) + " minimized:" + [SpikeKeys]::IsIconic($h) + " rect:" + $rect + " visibleBeforeClick:" + $visibleBeforeClick + " clicked:true foregroundTitle:'" + [SpikeKeys]::Title($now) + "'")
  } else {
    Write-Output "foreground=no-window"
    Write-Output ("window=visible top-level windows of the pid: " + $handles.Count)
  }
}
$map = @{ ctrl = 0x11; alt = 0x12; shift = 0x10; tab = 0x09; win = 0x5B }
$codes = @()
foreach ($part in $Keys.ToLower().Split('+')) {
  if ($map.ContainsKey($part)) { $codes += [byte]$map[$part] }
  elseif ($part.Length -eq 1) { $codes += [byte][char]$part.ToUpper() }
  else { throw "unknown key: $part" }
}
foreach ($c in $codes) { [SpikeKeys]::keybd_event($c, [byte][SpikeKeys]::MapVirtualKey($c, 0), 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
[array]::Reverse($codes)
foreach ($c in $codes) { [SpikeKeys]::keybd_event($c, [byte][SpikeKeys]::MapVirtualKey($c, 0), 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
