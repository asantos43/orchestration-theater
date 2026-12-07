# SPDX-License-Identifier: MPL-2.0
# Spike descartavel (Fase 13, P1): captura a tela inteira do Windows em PNG (em pixels reais).
param([string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System.Runtime.InteropServices;
public class SpikeDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[SpikeDpi]::SetProcessDPIAware() | Out-Null
$b = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
"$($b.Left) $($b.Top) $($b.Width) $($b.Height)"
