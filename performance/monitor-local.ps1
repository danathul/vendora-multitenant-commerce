$ErrorActionPreference="Stop"
if ((docker context show) -ne 'desktop-linux' -or $env:DOCKER_HOST) {throw "Expected local Docker Desktop"}
$port=docker port danaisolated-mysql-1 3306
if ($port -ne '127.0.0.1:14328') {throw "Expected lab MySQL"}
$secret=[guid]::NewGuid().ToString('N')
$sql=@"
CREATE USER IF NOT EXISTS 'lab_metrics'@'%' IDENTIFIED BY '$secret';
ALTER USER 'lab_metrics'@'%' IDENTIFIED BY '$secret';
GRANT PROCESS ON *.* TO 'lab_metrics'@'%';
GRANT SELECT ON performance_schema.* TO 'lab_metrics'@'%';
GRANT SHOW VIEW ON shopdb.* TO 'lab_metrics'@'%';
"@
$sql | docker exec -i danaisolated-mysql-1 mysql -uroot -plocal_test_only
if ($LASTEXITCODE) {throw "Local monitor setup failed"}
$env:MONITOR_DATABASE_URL="mysql://lab_metrics:$secret@127.0.0.1:14328/shopdb"
