# يطبّق كل سكربتات scripts/sql على كل قواعد البيانات المذكورة في .env (المفعّلة والمعلّقة).
# كل السكربتات آمنة للتكرار (IF NOT EXISTS)، فتشغيله على قاعدة طُبّق عليها سابقاً لا يضر.
# التشغيل من جذر المشروع:  .\scripts\sql\apply-all.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root

$scripts = @("import-module.sql", "product-addons.sql", "wholesale.sql", "vault.sql")

# اجمع روابط DATABASE_URL من .env مع اسم صاحبها (سطر التعليق الذي يسبقها)، بلا تكرار.
$dbs = [ordered]@{}
$label = ""
foreach ($line in Get-Content .env) {
  if ($line -match '^\s*#?\s*DATABASE_URL\s*=\s*(.+)$') {
    $url = $Matches[1].Trim().Trim('"', "'")
    $hostName = ([regex]::Match($url, '@([^./]+)')).Groups[1].Value
    if ($hostName -and -not $dbs.Contains($hostName)) { $dbs[$hostName] = @{ Url = $url; Label = $label } }
  }
  elseif ($line -match '^\s*#\s*(.+)$') { $label = $Matches[1].Trim() }
}

Write-Host "`nستُطبَّق السكربتات على هذه القواعد:" -ForegroundColor Cyan
foreach ($h in $dbs.Keys) { Write-Host ("  - {0}  ({1})" -f $h, $dbs[$h].Label) }
$answer = Read-Host "`nمتابعة؟ اكتب y للموافقة"
if ($answer -ne "y") { Write-Host "أُلغي."; exit }

$previous = $env:DATABASE_URL
$failed = @()
try {
  foreach ($h in $dbs.Keys) {
    Write-Host "`n=== $h ($($dbs[$h].Label)) ===" -ForegroundColor Yellow
    $env:DATABASE_URL = $dbs[$h].Url
    foreach ($s in $scripts) {
      Write-Host "  -> $s"
      npx prisma db execute --file "scripts/sql/$s"
      if ($LASTEXITCODE -ne 0) { $failed += "$h / $s"; Write-Host "  فشل $s — تُتخطّى بقية سكربتات هذه القاعدة" -ForegroundColor Red; break }
    }
  }
}
finally {
  # أعد المتغير كما كان حتى لا يطغى على .env في هذه النافذة
  if ($null -eq $previous) { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue } else { $env:DATABASE_URL = $previous }
}

if ($failed.Count -eq 0) { Write-Host "`nتم: كل السكربتات طُبّقت على كل القواعد." -ForegroundColor Green }
else { Write-Host "`nفشل في:" -ForegroundColor Red; $failed | ForEach-Object { Write-Host "  - $_" } }
