# Only operates on the synthetic project on a fresh, dedicated hosted VM.
param([int]$Width, [int]$Height, [int]$X, [int]$Y, [ValidateSet('click','title','amount')][string]$Mode)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { throw 'Not a hosted Windows runner' }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class LabWindow {
  [StructLayout(LayoutKind.Sequential)] public struct Pt { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref Pt p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Pt p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint type);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder text,int count);
  public static bool IsFixture(IntPtr h) {
    var name=new StringBuilder(300);
    GetWindowText(h,name,300);
    return name.ToString().Contains("vision-windows-probe");
  }
}
'@
[void][LabWindow]::SetProcessDPIAware()
$h = [LabWindow]::GetForegroundWindow()
[uint32]$ownerId = 0
[void][LabWindow]::GetWindowThreadProcessId($h,[ref]$ownerId)
if (!$ownerId -or (Get-Process -Id $ownerId).Path -ne $env:WEAPP_BIN) { exit 11 }
$rect = New-Object LabWindow+Rect
if (![LabWindow]::GetClientRect($h,[ref]$rect)) { exit 12 }
if ($rect.R -ne $Width -or $rect.B -ne $Height) { Write-Output "size=$($rect.R)x$($rect.B)"; exit 13 }
if (![LabWindow]::IsFixture($h)) { exit 14 }
if ($X -lt 20 -or $X -ge $Width-20 -or $Y -lt $Height*.12 -or $Y -ge $Height*.94) { exit 15 }
$pt = New-Object LabWindow+Pt
$pt.X = $X
$pt.Y = $Y
if (![LabWindow]::ClientToScreen($h,[ref]$pt)) { exit 16 }
function Test-ProjectPoint {
  return ([LabWindow]::GetForegroundWindow() -eq $h -and [LabWindow]::GetAncestor([LabWindow]::WindowFromPoint($pt),2) -eq $h)
}
if (!(Test-ProjectPoint)) { exit 17 }
if ($Mode -eq 'click') {
  if (![LabWindow]::SetCursorPos($pt.X,$pt.Y)) { exit 18 }
  Start-Sleep -Milliseconds 100
  if (!(Test-ProjectPoint)) { exit 19 }
  [LabWindow]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
  try { Start-Sleep -Milliseconds 85 }
  finally { [LabWindow]::mouse_event(4,0,0,0,[UIntPtr]::Zero) }
} else {
  $text = if ($Mode -eq 'title') { -join [char[]](0x5de5,0x8d44,0x6536,0x5165) } else { '123.45' }
  [System.Windows.Forms.SendKeys]::SendWait($text)
}
