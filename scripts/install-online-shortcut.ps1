$ErrorActionPreference = 'Stop'

$appUrl = 'https://msu-damyo-okculuk-rmy4.onrender.com'
$adminUrl = "$appUrl/admin"
$desktop = [Environment]::GetFolderPath('Desktop')

# Remove old local tunnel shortcut if present to avoid confusion
$oldLnk = Join-Path $desktop 'MSU DAMYO Okculuk Baslat.lnk'
if (Test-Path -LiteralPath $oldLnk) {
  Remove-Item -LiteralPath $oldLnk -Force -ErrorAction SilentlyContinue
}

# Create direct 7/24 Online HTTPS Desktop shortcuts (zero terminal window!)
$adminShortcut = Join-Path $desktop 'MSU DAMYO Okculuk (Yonetici Paneli).url'
$athleteShortcut = Join-Path $desktop 'MSU DAMYO Okculuk (Sporcu Ekrani).url'

@"
[InternetShortcut]
URL=$adminUrl
IconIndex=13
IconFile=%SystemRoot%\System32\shell32.dll
"@ | Set-Content -LiteralPath $adminShortcut -Encoding ASCII

@"
[InternetShortcut]
URL=$appUrl
IconIndex=14
IconFile=%SystemRoot%\System32\shell32.dll
"@ | Set-Content -LiteralPath $athleteShortcut -Encoding ASCII

Write-Host "=======================================================================" -ForegroundColor Cyan
Write-Host " [OK] 7/24 ONLINE MASAUSTU KISAYOLLARI OLUSTURULDU!" -ForegroundColor Green
Write-Host "=======================================================================" -ForegroundColor Cyan
Write-Host " 1) $adminShortcut" -ForegroundColor Yellow
Write-Host "    -> $adminUrl (Varsayilan PIN: 2026)"
Write-Host " 2) $athleteShortcut" -ForegroundColor Yellow
Write-Host "    -> $appUrl"
Write-Host ""
Write-Host " Artık siyah terminal acmadan cift tiklayip her cihazla QR/sifre paylasabilirsiniz!" -ForegroundColor Green

Start-Process $adminUrl
