# Only operates on the synthetic project on a fresh, dedicated hosted VM.
param([int]$Width, [int]$Height, [int]$X, [int]$Y, [ValidateSet('click','title','amount')][string]$Mode)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { throw 'Not a hosted Windows runner' }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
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
if ($rect.R -ne $Width -or $rect.B -lt $Height -or $rect.B -gt ($Height+65)) { Write-Output "size=$($rect.R)x$($rect.B)"; exit 13 }
$titleMatch = [LabWindow]::IsFixture($h)
if ($X -lt 20 -or $X -ge $Width-20 -or $Y -lt $Height*.12 -or $Y -ge $Height*.94) { exit 15 }
$pt = New-Object LabWindow+Pt
if (![LabWindow]::ClientToScreen($h,[ref]$pt)) { exit 16 }
if ($pt.X -lt 0 -or $pt.Y -lt 0) { exit 20 }
$screen = [System.Drawing.Bitmap]::new($rect.R,$rect.B)
$reference = [System.Drawing.Bitmap]::new((Join-Path $PWD 'frame-local.png'))
$graphics = [System.Drawing.Graphics]::FromImage($screen)
try {
  $graphics.CopyFromScreen($pt.X,$pt.Y,0,0,$screen.Size)
  $minError = 1000000
  $best = -1
  for ($dy=0; $dy -le ($rect.B-$Height); $dy++) {
    $bad = 0
    for ($row=40; $row -lt ($Height-30); $row+=13) {
      for ($col=42; $col -lt ($Width-40); $col+=13) {
        $a = $reference.GetPixel($col,$row)
        $b = $screen.GetPixel($col,($row+$dy))
        if ([math]::Abs($a.G-$b.G) -gt 18 -or [math]::Abs($a.R-$b.R) -gt 18 -or [math]::Abs($a.B-$b.B) -gt 18) { $bad++ }
      }
    }
    if ($bad -lt $minError) { $minError=$bad; $best=$dy }
  }
  Write-Output "offset=$best error=$minError title=$titleMatch"
  if ($best -lt 0 -or $minError -gt 18) { exit 21 }
  $localBad=0
  for ($row=$Y-16; $row -le ($Y+16); $row+=2) {
    for ($col=$X-16; $col -le ($X+16); $col+=2) {
      if ([math]::Abs($reference.GetPixel($col,$row).G-$screen.GetPixel($col,($row+$best)).G) -gt 24) { $localBad++ }
    }
  }
  if ($localBad -gt 18) { exit 22 }
} finally {
  $graphics.Dispose()
  $reference.Dispose()
  $screen.Dispose()
}
$pt.X += $X
$pt.Y += $Y + $best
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
  [System.Windows.Forms.Clipboard]::SetText($text)
  if (!(Test-ProjectPoint)) { exit 24 }
  [System.Windows.Forms.SendKeys]::SendWait('^v')
}
