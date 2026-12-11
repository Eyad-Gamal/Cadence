<#
.SYNOPSIS
  Deploys Cadence to Ubuntu Docker home server (scorpio-server) at /srv/apps/cadence.

.DESCRIPTION
  1. Packages the repo into a clean tar.gz archive (excluding node_modules, dist, .git, local DB/uploads, .env*).
  2. Uploads via scp to scorpio-server and extracts to /srv/apps/cadence/.
  3. Installs deploy/scorpio-server/docker-compose.yml as /srv/apps/cadence/docker-compose.yml.
  4. Generates strong cryptographic .env.production secrets remotely if missing.
  5. Builds & starts the `cadence` container on the `proxy` network bound ONLY to 127.0.0.1:4000.
  6. Verifies http://127.0.0.1:4000/api/v1/health and prints Caddyfile, services.json, and Tailscale Funnel commands.

.EXAMPLE
  .\deploy\scorpio-server\deploy-to-scorpio.ps1

.EXAMPLE
  .\deploy\scorpio-server\deploy-to-scorpio.ps1 -PublicUrl "https://cadence.yourdomain.com"
#>
[CmdletBinding()]
param(
  [string]$HostAddr = "100.119.226.28",
  [string]$User = "eyad-gamal",
  [string]$PublicUrl = "https://scorpio-server.tail7c581d.ts.net",
  [string]$LanIp = "192.168.1.5",
  [string]$RemoteDir = "/srv/apps/cadence"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$PublicOrigin = $PublicUrl.TrimEnd("/")
$Target = "$User@$HostAddr"
$ArchiveName = "cadence-deploy-$(Get-Date -Format 'yyyyMMdd-HHmmss').tar.gz"
$LocalArchive = Join-Path $env:TEMP $ArchiveName
$RemoteArchive = "/tmp/$ArchiveName"

Write-Host ""
Write-Host "=== Cadence Deployment -> scorpio-server ($Target) ===" -ForegroundColor Cyan
Write-Host "Project root : $ProjectRoot"
Write-Host "Remote dir   : $RemoteDir"
Write-Host "Public URL   : $PublicOrigin"
Write-Host ""

# Ensure required local tools exist
foreach ($tool in @("tar", "ssh", "scp")) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    throw "Required command '$tool' was not found in PATH."
  }
}

try {
  Write-Host "[1/5] Creating clean deployment archive..." -ForegroundColor Yellow
  Push-Location $ProjectRoot
  try {
    & tar -czf $LocalArchive `
      --exclude=".git" `
      --exclude="node_modules" `
      --exclude="client/node_modules" `
      --exclude="server/node_modules" `
      --exclude="client/dist" `
      --exclude="server/data" `
      --exclude="server/uploads" `
      --exclude=".env" `
      --exclude=".env.local" `
      --exclude=".env.production" `
      --exclude=".env.*.local" `
      --exclude="*.db" `
      --exclude="*.db-shm" `
      --exclude="*.db-wal" `
      --exclude="*.sqlite" `
      --exclude="*.log" `
      .
    if ($LASTEXITCODE -ne 0) {
      throw "tar failed with exit code $LASTEXITCODE."
    }
  } finally {
    Pop-Location
  }

  $sizeMb = [Math]::Round((Get-Item $LocalArchive).Length / 1MB, 2)
  Write-Host "      Archive created ($sizeMb MB)." -ForegroundColor Green

  Write-Host "[2/5] Preparing remote directory and uploading archive via scp..." -ForegroundColor Yellow
  & ssh $Target "mkdir -p '$RemoteDir' '$RemoteDir/data' '$RemoteDir/uploads'"
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to create remote directory '$RemoteDir' on $Target."
  }

  & scp $LocalArchive "${Target}:${RemoteArchive}"
  if ($LASTEXITCODE -ne 0) {
    throw "scp upload failed with exit code $LASTEXITCODE."
  }

  Write-Host "[3/5] Extracting files, installing compose config, and ensuring .env.production..." -ForegroundColor Yellow
  $remoteScriptTemplate = @'
set -euo pipefail
cd '__REMOTE_DIR__'
tar -xzf '__REMOTE_ARCHIVE__' -C '__REMOTE_DIR__'
rm -f '__REMOTE_ARCHIVE__'
cp -f '__REMOTE_DIR__/deploy/scorpio-server/docker-compose.yml' '__REMOTE_DIR__/docker-compose.yml'
mkdir -p '__REMOTE_DIR__/data' '__REMOTE_DIR__/uploads'
# Non-root container user (node = UID 1000) needs write access to data & uploads
chown -R 1000:1000 '__REMOTE_DIR__/data' '__REMOTE_DIR__/uploads' 2>/dev/null || sudo chown -R 1000:1000 '__REMOTE_DIR__/data' '__REMOTE_DIR__/uploads' 2>/dev/null || chmod -R 775 '__REMOTE_DIR__/data' '__REMOTE_DIR__/uploads'

if [ ! -f '__REMOTE_DIR__/.env.production' ]; then
  echo '[Remote] Generating strong production secrets (.env.production)...'
  if command -v node >/dev/null 2>&1; then
    node '__REMOTE_DIR__/deploy/setup-secrets.mjs' --domain '__PUBLIC_ORIGIN__' --out '__REMOTE_DIR__/.env.production'
  else
    docker run --rm -v '__REMOTE_DIR__:/work' -w /work node:24-alpine node deploy/setup-secrets.mjs --domain '__PUBLIC_ORIGIN__' --out /work/.env.production
  fi
  chmod 600 '__REMOTE_DIR__/.env.production'
else
  echo '[Remote] Existing .env.production preserved (secrets untouched).'
fi

if ! docker network inspect proxy >/dev/null 2>&1; then
  echo '[Remote] Creating external Docker network: proxy'
  docker network create proxy
fi

echo '[Remote] Building and starting cadence container...'
docker compose up -d --build
'@
  $remoteScript = $remoteScriptTemplate.
    Replace('__REMOTE_DIR__', $RemoteDir).
    Replace('__REMOTE_ARCHIVE__', $RemoteArchive).
    Replace('__PUBLIC_ORIGIN__', $PublicOrigin)
  # Normalize CRLF -> LF before piping to remote bash
  $remoteScriptLf = $remoteScript -replace "`r`n", "`n"
  $remoteScriptLf | & ssh $Target "bash -s"
  if ($LASTEXITCODE -ne 0) {
    throw "Remote build/deploy failed with exit code $LASTEXITCODE."
  }

  Write-Host "[4/5] Verifying live health endpoint on 127.0.0.1:4000..." -ForegroundColor Yellow
  $healthScript = @'
set -euo pipefail
for i in $(seq 1 20); do
  if out=$(curl -fsS http://127.0.0.1:4000/api/v1/health 2>/dev/null); then
    echo "HEALTH_OK: $out"
    exit 0
  fi
  sleep 1.5
done
echo "Health check failed. Recent container logs:"
docker logs --tail 40 cadence
exit 1
'@
  ($healthScript -replace "`r`n", "`n") | & ssh $Target "bash -s"
  if ($LASTEXITCODE -ne 0) {
    throw "Cadence health check failed on scorpio-server."
  }

  Write-Host "[5/5] Deployment complete!" -ForegroundColor Green
  Write-Host ""
  Write-Host "================ NEXT STEPS ON SCORPIO-SERVER ================" -ForegroundColor Cyan
  Write-Host "IMPORTANT: Browsers require HTTPS for WebRTC camera, mic & screen share!" -ForegroundColor Yellow
  Write-Host ""
  Write-Host "1) Instant Public HTTPS via Tailscale Funnel (recommended quick launch):" -ForegroundColor White
  Write-Host "   ssh $Target `"sudo tailscale funnel --bg 4000`""
  Write-Host "   Open: $PublicOrigin"
  Write-Host ""
  Write-Host "2) Existing Caddy Proxy (/srv/apps/proxy/Caddyfile) — custom domain (best for public marketing):" -ForegroundColor White
  Write-Host @"
   cadence.yourdomain.com {
       encode zstd gzip
       request_body {
           max_size 12MB
       }
       header {
           Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
           -Server
       }
       reverse_proxy cadence:4000
   }
"@
  Write-Host "   Reload Caddy: ssh $Target `"cd /srv/apps/proxy && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`""
  Write-Host "   (If switching to a custom domain, update PUBLIC_URL & CLIENT_ORIGIN in $RemoteDir/.env.production and run `docker compose up -d`.)"
  Write-Host ""
  Write-Host "3) Dashboard entry (services.json):" -ForegroundColor White
  Write-Host @"
   {
     "name": "Cadence",
     "description": "Encrypted Spatial Video & Collaboration Studio",
     "url": "$PublicOrigin",
     "lanUrl": "http://${LanIp}:4000",
     "icon": "video",
     "healthUrl": "http://127.0.0.1:4000/api/v1/health"
   }
"@
  Write-Host "==============================================================" -ForegroundColor Cyan
} finally {
  if (Test-Path $LocalArchive) {
    Remove-Item -Force $LocalArchive -ErrorAction SilentlyContinue
  }
}
