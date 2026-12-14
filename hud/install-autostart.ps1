# Start the Admin Brain HUD automatically when you sign in to Windows (so the phone can always reach it).
# Run once from the repo root:   powershell -ExecutionPolicy Bypass -File hud\install-autostart.ps1
# Remove it again:               powershell -ExecutionPolicy Bypass -File hud\install-autostart.ps1 -Remove
param([switch]$Remove)

$TaskName = 'AdminBrainHUD'
$Repo = Split-Path -Parent $PSScriptRoot

if ($Remove) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Removed scheduled task '$TaskName'."
  return
}

$node = (Get-Command node -ErrorAction Stop).Source
$cmd = "Set-Location -LiteralPath '$Repo'; & '$node' hud/server.js"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -Command `"$cmd`"" -WorkingDirectory $Repo
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Description 'Admin Brain HUD (desktop on :4173, phone via Tailscale on :4174)' -Force | Out-Null
Write-Host "Registered '$TaskName': the HUD starts at sign-in. Start it now with:  Start-ScheduledTask -TaskName $TaskName"
