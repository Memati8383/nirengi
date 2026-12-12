<#
Nirengi veri toplama bekcisi (Windows / PowerShell).

GitHub'in `schedule` tetikleyicisi bu depoda hic calismadigi icin son toplama
kosusu 25 dakikadan eskiyse is akisini `workflow_dispatch` ile tetikler.
Token depoda tutulmaz; `gh` CLI'nin Windows kimlik kasasindaki oturumu
kullanilir. Gorev Zamanlayici'ya 10 dakikada bir calisacak sekilde eklenir.

Kurulum (yonetici gerekmez):
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\watchdog.ps1 -Install

Elle deneme:
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\watchdog.ps1

Durum:
  schtasks /Query /TN "Nirengi veri toplama bekcisi" /V /FO LIST

Kaldirma:
  schtasks /Delete /TN "Nirengi veri toplama bekcisi" /F

Not: Bu dosya bilerek ASCII tutulur; Windows PowerShell 5.1 BOM'suz dosyalari
ANSI okur ve Turkce karakterler bozulur.
#>
param(
    [string]$Repo = "Memati8383/nirengi",
    [string]$Workflow = "collect-data.yml",
    [int]$MaxAgeMinutes = 25,
    [int]$IntervalMinutes = 10,
    [switch]$Install
)

$ErrorActionPreference = "Stop"

$scriptPath = $MyInvocation.MyCommand.Path
$taskName = "Nirengi veri toplama bekcisi"

if ($Install) {
    $action = New-ScheduledTaskAction -Execute "powershell.exe" `
        -Argument ('-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $scriptPath)
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
        -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger `
        -Settings $settings -Description "Nirengi veri toplamayi 25 dakikadan eskiyse tetikler." `
        -Force | Out-Null
    Write-Output "gorev kuruldu: $taskName (her $IntervalMinutes dk)"
    exit 0
}

$gh = "C:\Program Files\GitHub CLI\gh.exe"
if (-not (Test-Path $gh)) {
    $found = Get-Command gh -ErrorAction SilentlyContinue
    if ($found) { $gh = $found.Source } else { throw "gh CLI bulunamadi" }
}

$logDir = Join-Path $env:LOCALAPPDATA "Nirengi"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logPath = Join-Path $logDir "watchdog.log"

function Write-Log([string]$Message) {
    $stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    Add-Content -Path $logPath -Value "$stamp $Message" -Encoding UTF8
}

# Gunluk sonsuz buyumesin: 128 KB'i gecince son 200 satir tutulur.
if ((Test-Path $logPath) -and ((Get-Item $logPath).Length -gt 128KB)) {
    Get-Content $logPath -Tail 200 | Set-Content $logPath -Encoding UTF8
}

try {
    $raw = & $gh run list --repo $Repo --workflow $Workflow --limit 1 `
        --json createdAt,event,status 2>$null
    $latest = $null
    if ($raw) {
        $latest = @($raw | ConvertFrom-Json) | Select-Object -First 1
    }

    if ($latest) {
        $created = [datetime]::Parse($latest.createdAt).ToUniversalTime()
        $age = ((Get-Date).ToUniversalTime() - $created).TotalMinutes
        if ($latest.status -in @("queued", "in_progress", "waiting", "requested", "pending")) {
            Write-Log ("skipped: run in progress ({0})" -f $latest.status)
            exit 0
        }
        if ($age -lt $MaxAgeMinutes) {
            Write-Log ("skipped: last run {0:N0} min ago ({1})" -f $age, $latest.event)
            exit 0
        }
        $note = "last run {0:N0} min ago ({1})" -f $age, $latest.event
    } else {
        $note = "no previous run"
    }

    & $gh workflow run $Workflow --repo $Repo 2>&1 | Out-Null
    Write-Log ("triggered: {0}" -f $note)
    exit 0
} catch {
    Write-Log ("ERROR: {0}" -f $_.Exception.Message)
    exit 1
}
