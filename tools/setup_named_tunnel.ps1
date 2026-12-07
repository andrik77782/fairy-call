# named tunnel до локальної GPU + підказки для Cloudflare Access.
#
# Навіщо: quick tunnel (*.trycloudflare.com) ефемерний і відкритий для всіх.
# Named tunnel дає стабільний hostname, а Cloudflare Access закриває його
# service-токеном (заголовки додає проксі через LLM_UPSTREAM_HEADERS).
#
# Приклад:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools/setup_named_tunnel.ps1 -Hostname gpu.example.com
#
# Передумови:
#   winget install --id Cloudflare.cloudflared
#   cloudflared tunnel login        # один раз, інтерактивно, у браузері
#   Домен має бути в Cloudflare (NS делеговані).

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Hostname,
  [string]$TunnelName = 'fairy-gpu',
  [int]$LocalPort = 10100,
  [switch]$InstallService
)

$ErrorActionPreference = 'Stop'

function Find-Cloudflared {
  $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $fallback = 'C:\Program Files (x86)\cloudflared\cloudflared.exe'
  if (Test-Path $fallback) { return $fallback }
  throw 'cloudflared не знайдено. Встановіть: winget install --id Cloudflare.cloudflared'
}

$exe = Find-Cloudflared
$homeDir = Join-Path $env:USERPROFILE '.cloudflared'
$cert = Join-Path $homeDir 'cert.pem'

Write-Host "cloudflared : $exe"
Write-Host "hostname    : $Hostname"
Write-Host "tunnel      : $TunnelName"
Write-Host "upstream    : http://127.0.0.1:$LocalPort"
Write-Host ''

if (-not (Test-Path $cert)) {
  Write-Host 'Немає сертифіката Cloudflare (~/.cloudflared/cert.pem).' -ForegroundColor Yellow
  Write-Host 'Виконайте один раз вручну, у звичайному вікні (відкриється браузер):'
  Write-Host ('  "' + $exe + '" tunnel login')
  Write-Host 'Потім повторіть цей скрипт.'
  exit 1
}

$local = $null
try {
  $local = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$LocalPort/v1/models" -TimeoutSec 4
} catch { }
if ($local) {
  Write-Host "llama-server відповідає на 127.0.0.1:$LocalPort" -ForegroundColor Green
} else {
  Write-Warning "127.0.0.1:$LocalPort зараз не відповідає — тунель створимо, але перевірте llama-server."
}

# --- тунель ---------------------------------------------------------------
$tunnels = @()
try {
  $json = & $exe tunnel list --output json 2>$null
  if ($LASTEXITCODE -eq 0 -and $json) { $tunnels = $json | ConvertFrom-Json }
} catch { }

$existing = $tunnels | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
if (-not $existing) {
  Write-Host "Створюю тунель $TunnelName ..."
  & $exe tunnel create $TunnelName
  if ($LASTEXITCODE -ne 0) { throw 'Не вдалося створити тунель.' }

  $json = & $exe tunnel list --output json
  $tunnels = $json | ConvertFrom-Json
  $existing = $tunnels | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
}
if (-not $existing) { throw "Тунель $TunnelName не знайдено після створення." }

$tunnelId = $existing.id
$credFile = Join-Path $homeDir ("{0}.json" -f $tunnelId)
$credentials = $credFile.Replace('\', '/')
Write-Host "tunnel id   : $tunnelId" -ForegroundColor Green
if (-not (Test-Path $credFile)) {
  throw "Немає файлу облікових даних тунелю: $credentials"
}

# --- DNS ------------------------------------------------------------------
Write-Host "Створюю DNS-маршрут $Hostname -> $TunnelName ..."
& $exe tunnel route dns $TunnelName $Hostname
if ($LASTEXITCODE -ne 0) {
  Write-Warning "DNS не створено (можливо, запис уже є). Перевірте в Cloudflare DNS: $Hostname"
}

# --- конфіг ---------------------------------------------------------------
$configPath = Join-Path $homeDir ("{0}.yml" -f $TunnelName)
$yaml = @"
tunnel: $tunnelId
credentials-file: $credentials
ingress:
  - hostname: $Hostname
    service: http://127.0.0.1:$LocalPort
  - service: http_status:404
"@
Set-Content -Path $configPath -Value $yaml -Encoding utf8
Write-Host "конфіг      : $configPath" -ForegroundColor Green

if ($InstallService) {
  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $admin) { throw 'Для -InstallService потрібні права адміністратора.' }
  $defaultConfig = Join-Path $homeDir 'config.yml'
  if (Test-Path $defaultConfig) {
    $backup = "$defaultConfig.bak-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
    Copy-Item $defaultConfig $backup
    Write-Host "попередній config.yml збережено: $backup"
  }
  Copy-Item $configPath $defaultConfig -Force
  & $exe service install
  if ($LASTEXITCODE -ne 0) { throw 'Не вдалося встановити службу cloudflared.' }
  Start-Service cloudflared -ErrorAction SilentlyContinue
  Write-Host 'Службу cloudflared встановлено й запущено.' -ForegroundColor Green
} else {
  Write-Host ''
  Write-Host 'Запуск (окреме вікно, тримати відкритим):'
  Write-Host ('  "' + $exe + '" tunnel --config "' + $configPath + '" run ' + $TunnelName)
  Write-Host 'Або запустіть цей скрипт з -InstallService (від адміністратора), щоб зробити службу.'
}

Write-Host ''
Write-Host '=== Далі: закрити тунель Cloudflare Access ===' -ForegroundColor Cyan
Write-Host '1. Zero Trust -> Access -> Applications -> Add an application -> Self-hosted.'
Write-Host "   Domain: $Hostname"
Write-Host '   Policy: Action = Service Auth, Include = Service Token (створіть його в Access -> Service Auth).'
Write-Host '2. Збережіть Client ID і Client Secret (секрет показується один раз).'
Write-Host '3. У Vercel -> Environment Variables (БЕЗ префікса VITE_):'
Write-Host "   LLM_UPSTREAM_URL=https://$Hostname/v1/chat/completions"
Write-Host '   LLM_UPSTREAM_HEADERS={"CF-Access-Client-Id":"<id>","CF-Access-Client-Secret":"<secret>"}'
Write-Host '4. Redeploy у Vercel — зміна env не діє без нового деплою.'
Write-Host ''
Write-Host 'Перевірка після Access (без токена має бути 403, з токеном — 200):'
Write-Host "  curl.exe -i https://$Hostname/v1/models"
Write-Host ''
