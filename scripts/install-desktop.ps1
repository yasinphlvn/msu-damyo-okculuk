$ErrorActionPreference = 'Stop'

$appDir = Join-Path $env:USERPROFILE 'msu-damyo-okculuk'
Write-Host "=======================================================================" -ForegroundColor Cyan
Write-Host " MSU DAMYO Okculuk — Masaustu Kisayol Kurulumu" -ForegroundColor Yellow
Write-Host "=======================================================================" -ForegroundColor Cyan

if (Get-Command git -ErrorAction SilentlyContinue) {
  if (Test-Path (Join-Path $appDir '.git')) {
    Write-Host "[1/3] Mevcut proje guncelleniyor: $appDir"
    git -C $appDir pull --ff-only
  } else {
    if (Test-Path $appDir) { Remove-Item $appDir -Recurse -Force }
    Write-Host "[1/3] Proje GitHub'dan indiriliyor: $appDir"
    git clone https://github.com/yasinphlvn/msu-damyo-okculuk.git $appDir
  }
} else {
  Write-Host "[1/3] Proje ZIP olarak indiriliyor: $appDir"
  $zip = Join-Path $env:TEMP 'msu-damyo-okculuk.zip'
  $tmp = Join-Path $env:TEMP 'msu-damyo-extract'
  Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/yasinphlvn/msu-damyo-okculuk/archive/refs/heads/main.zip' -OutFile $zip
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  if (Test-Path $appDir) { Remove-Item $appDir -Recurse -Force }
  Move-Item (Join-Path $tmp 'msu-damyo-okculuk-main') $appDir
  Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path (Join-Path $appDir 'node_modules'))) {
  Write-Host "[2/3] Paketler kuruluyor (npm install)..."
  Push-Location $appDir
  try {
    npm install --no-audit --no-fund
  } finally {
    Pop-Location
  }
} else {
  Write-Host "[2/3] Paketler zaten kurulu."
}

$desktop = [Environment]::GetFolderPath('Desktop')
$lnkPath = Join-Path $desktop 'MSU DAMYO Okculuk Baslat.lnk'
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($lnkPath)
$sc.TargetPath = Join-Path $appDir 'START-FREE-ONLINE.bat'
$sc.WorkingDirectory = $appDir
$sc.Description = 'MSU Deniz Astsubay MYO Okculuk Canli Skor Sistemi (Y.G APEX)'
$sc.IconLocation = 'shell32.dll,13'
$sc.Save()

Write-Host ""
Write-Host "[3/3] KURULUM TAMAMLANDI!" -ForegroundColor Green
Write-Host "Masaustu kisayolu olusturuldu: $lnkPath" -ForegroundColor Green
Write-Host "Artik masaustunuzdeki 'MSU DAMYO Okculuk Baslat' simgesine cift tiklayabilirsiniz." -ForegroundColor Yellow
