$ErrorActionPreference = 'Stop'

# Use ASCII path (avoids Turkish I/i & 8.3 short-path YASN~1 issues in PowerShell/CMD/npm)
$baseDir = if ($env:PUBLIC -and (Test-Path $env:PUBLIC)) { $env:PUBLIC } else { 'C:\' }
$appDir = Join-Path $baseDir 'msu-damyo-okculuk'
$workTmp = Join-Path $baseDir 'msu-damyo-okculuk-tmp'
$zipFile = Join-Path $baseDir 'msu-damyo-okculuk.zip'

Write-Host "=======================================================================" -ForegroundColor Cyan
Write-Host " MSU DAMYO Okculuk - Masaustu Kisayol & Online HTTPS Kurulumu" -ForegroundColor Yellow
Write-Host "=======================================================================" -ForegroundColor Cyan

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (Get-Command git -ErrorAction SilentlyContinue) {
  if (Test-Path -LiteralPath (Join-Path $appDir '.git')) {
    Write-Host "[1/4] Mevcut proje guncelleniyor: $appDir"
    git -C $appDir pull --ff-only
  } else {
    if (Test-Path -LiteralPath $appDir) { Remove-Item -LiteralPath $appDir -Recurse -Force }
    Write-Host "[1/4] Proje GitHub'dan indiriliyor: $appDir"
    git clone https://github.com/yasinphlvn/msu-damyo-okculuk.git $appDir
  }
} else {
  Write-Host "[1/4] Proje ZIP olarak indiriliyor: $appDir"
  if (Test-Path -LiteralPath $zipFile) { Remove-Item -LiteralPath $zipFile -Force }
  if (Test-Path -LiteralPath $workTmp) { Remove-Item -LiteralPath $workTmp -Recurse -Force }

  Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/yasinphlvn/msu-damyo-okculuk/archive/refs/heads/main.zip' -OutFile $zipFile

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::ExtractToDirectory($zipFile, $workTmp)

  $extractedRoot = Join-Path $workTmp 'msu-damyo-okculuk-main'
  if (-not (Test-Path -LiteralPath $extractedRoot)) {
    throw "Arsiv icinde proje klasoru bulunamadi: $extractedRoot"
  }

  # Preserve existing local database and cached cloudflared binary when updating
  $oldDb = Join-Path $appDir 'data\archery-db.json'
  $savedDb = $null
  if (Test-Path -LiteralPath $oldDb) {
    $savedDb = Join-Path $baseDir 'msu-damyo-db-backup.json'
    Copy-Item -LiteralPath $oldDb -Destination $savedDb -Force
  }
  $oldCf = Join-Path $appDir '.cache\cloudflared.exe'
  $savedCf = $null
  if (Test-Path -LiteralPath $oldCf) {
    $savedCf = Join-Path $baseDir 'msu-damyo-cf-cache.exe'
    Copy-Item -LiteralPath $oldCf -Destination $savedCf -Force
  }

  if (Test-Path -LiteralPath $appDir) { Remove-Item -LiteralPath $appDir -Recurse -Force }
  [System.IO.Directory]::Move($extractedRoot, $appDir)

  if ($savedDb -and (Test-Path -LiteralPath $savedDb)) {
    $dataDir = Join-Path $appDir 'data'
    if (-not (Test-Path -LiteralPath $dataDir)) { New-Item -ItemType Directory -Path $dataDir | Out-Null }
    Copy-Item -LiteralPath $savedDb -Destination (Join-Path $dataDir 'archery-db.json') -Force
    Remove-Item -LiteralPath $savedDb -Force -ErrorAction SilentlyContinue
  }
  if ($savedCf -and (Test-Path -LiteralPath $savedCf)) {
    $cacheDir0 = Join-Path $appDir '.cache'
    if (-not (Test-Path -LiteralPath $cacheDir0)) { New-Item -ItemType Directory -Path $cacheDir0 | Out-Null }
    Copy-Item -LiteralPath $savedCf -Destination (Join-Path $cacheDir0 'cloudflared.exe') -Force
    Remove-Item -LiteralPath $savedCf -Force -ErrorAction SilentlyContinue
  }

  Remove-Item -LiteralPath $zipFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $workTmp -Recurse -Force -ErrorAction SilentlyContinue
}

# Use ASCII npm cache & temp folder so Turkish username never breaks npm
$cacheDir = Join-Path $appDir '.cache'
$cacheTmp = Join-Path $cacheDir 'tmp'
$cacheNpm = Join-Path $cacheDir 'npm'
New-Item -ItemType Directory -Path $cacheTmp -Force | Out-Null
New-Item -ItemType Directory -Path $cacheNpm -Force | Out-Null

if (-not (Test-Path -LiteralPath (Join-Path $appDir 'node_modules\express'))) {
  Write-Host "[2/4] Paketler kuruluyor (npm install)..."
  $prevTemp = $env:TEMP
  $prevTmp = $env:TMP
  $prevNpmCache = $env:npm_config_cache
  $env:TEMP = $cacheTmp
  $env:TMP = $cacheTmp
  $env:npm_config_cache = $cacheNpm
  Push-Location -LiteralPath $appDir
  try {
    npm install --no-audit --no-fund
  } finally {
    Pop-Location
    $env:TEMP = $prevTemp
    $env:TMP = $prevTmp
    $env:npm_config_cache = $prevNpmCache
  }
} else {
  Write-Host "[2/4] Paketler zaten kurulu."
}

# Pre-download official cloudflared.exe so Online HTTPS QR connects in ~2 seconds!
$cfExe = Join-Path $cacheDir 'cloudflared.exe'
if (-not (Test-Path -LiteralPath $cfExe)) {
  Write-Host "[3/4] Online HTTPS tunel istemcisi (cloudflared.exe) indiriliyor..."
  try {
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $cfExe
    Write-Host "      cloudflared.exe hazir!" -ForegroundColor Green
  } catch {
    Write-Host "      [UYARI] cloudflared.exe indirilemedi, baslatirken yedek HTTPS tuneli kullanilacak." -ForegroundColor Yellow
  }
} else {
  Write-Host "[3/4] Online HTTPS tunel istemcisi zaten hazir."
}

# Point shortcut to cmd.exe /k so the window NEVER flashes and closes silently
$desktop = [Environment]::GetFolderPath('Desktop')
$lnkPath = Join-Path $desktop 'MSU DAMYO Okculuk Baslat.lnk'
$cmdExe = Join-Path $env:SystemRoot 'System32\cmd.exe'
$batPath = Join-Path $appDir 'START-FREE-ONLINE.bat'

$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($lnkPath)
$sc.TargetPath = $cmdExe
$sc.Arguments = "/k `"$batPath`""
$sc.WorkingDirectory = $appDir
$sc.Description = 'MSU Deniz Astsubay MYO Okculuk Canli Skor Sistemi (Y.G APEX)'
$sc.IconLocation = 'shell32.dll,13'
$sc.Save()

Write-Host ""
Write-Host "[4/4] KURULUM TAMAMLANDI!" -ForegroundColor Green
Write-Host "Proje klasoru    : $appDir" -ForegroundColor Cyan
Write-Host "Masaustu kisayolu: $lnkPath" -ForegroundColor Green
Write-Host "Artik masaustunuzdeki 'MSU DAMYO Okculuk Baslat' simgesine cift tiklayabilirsiniz." -ForegroundColor Yellow
