param([switch]$Initialize)
$ErrorActionPreference="Stop"
Set-Location "$PSScriptRoot/.."
if ($env:DOCKER_HOST -or (docker context show) -ne "desktop-linux") { throw "Use local Docker Desktop" }
$env:DATABASE_URL="mysql://app:app@127.0.0.1:14328/shopdb"
$env:MONITOR_DATABASE_URL=$env:DATABASE_URL
$env:REDIS_URL="redis://127.0.0.1:17382"
$env:ELASTIC_URL="http://127.0.0.1:19328"
$env:SESSION_SECRET=[guid]::NewGuid().ToString("N")
$env:PORT="3047"
$env:LAB_SANDBOX="1"
if (!$env:LAB_PYTHON) { $env:LAB_PYTHON="python" }
function Invoke-LabCommand {
  $cmd,$rest=$args
  & $cmd @rest
  if ($LASTEXITCODE) {throw "Failed to run $cmd"}
}
Invoke-LabCommand docker compose -p danaisolated -f performance/compose.yaml up -d
for ($n=0;$n -lt 90;$n++){
  try {
    $null=Invoke-WebRequest "$env:ELASTIC_URL/" -UseBasicParsing -TimeoutSec 2
    docker exec danaisolated-mysql-1 mysqladmin ping -uapp -papp 2>$null
    if (!$LASTEXITCODE) {break}
  } catch {}
  Start-Sleep -Seconds 2
}
if ($n -ge 90) {throw "Local services unavailable"}
Invoke-LabCommand npm.cmd run db:generate
if ($Initialize) {
  Invoke-LabCommand $env:LAB_PYTHON performance/setup_local.py
  Invoke-LabCommand $env:LAB_PYTHON performance/worker.py seed
  Invoke-LabCommand node seed.js
}
Invoke-LabCommand npm.cmd run build
node server.js
