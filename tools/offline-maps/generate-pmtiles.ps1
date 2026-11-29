<#
.SYNOPSIS
  Genera los archivos .pmtiles regionales para el modo offline de Cervezas Finas CRM
  y actualiza hosting_maps/manifest.json automáticamente.
  Luego solo sube el contenido de tools/offline-maps/hosting_maps/ a public_html/maps/ en cervezasfinas.com.
#>

param(
    [string]$ProtomapsDate = "",
    [int]$MaxZoom = 15,
    [string]$RegionGeoJson = ""
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$OutDir = Join-Path $ScriptDir "hosting_maps"
$BinDir = Join-Path $ScriptDir "bin"
$PmtilesExe = Join-Path $BinDir "pmtiles.exe"

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

# 1. Descargar pmtiles CLI si no existe
if (-not (Test-Path $PmtilesExe)) {
    Write-Host "Descargando pmtiles CLI para Windows..." -ForegroundColor Cyan
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/protomaps/go-pmtiles/releases/latest"
    $asset = $release.assets | Where-Object { $_.name -match "Windows_x86_64\.zip$" } | Select-Object -First 1
    if (-not $asset) {
        throw "No se encontró el binario Windows_x86_64.zip de go-pmtiles."
    }
    $zipPath = Join-Path $BinDir "pmtiles.zip"
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zipPath
    Expand-Archive -Path $zipPath -DestinationPath $BinDir -Force
    Remove-Item $zipPath -Force
}

# 2. Resolver última fecha de build diaria de Protomaps (si no se pasó)
if (-not $ProtomapsDate) {
    $builds = Invoke-RestMethod -Uri "https://build-metadata.protomaps.dev/builds.json"
    $latest = $builds | Sort-Object key -Descending | Select-Object -First 1
    $SourceUrl = "https://build.protomaps.com/$($latest.key)"
} else {
    $SourceUrl = "https://build.protomaps.com/$ProtomapsDate.pmtiles"
}

Write-Host "Fuente Protomaps: $SourceUrl (maxzoom=$MaxZoom)" -ForegroundColor Green

$ManifestPath = Join-Path $OutDir "manifest.json"
$manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json

foreach ($reg in $manifest.regions) {
    $outFile = Join-Path $OutDir $reg.file
    $bboxStr = ($reg.bbox -join ",")

    Write-Host "`nExtrayendo región [$($reg.id)] ($($reg.name)) -> $outFile" -ForegroundColor Yellow
    if ($RegionGeoJson -and (Test-Path $RegionGeoJson)) {
        & $PmtilesExe extract $SourceUrl $outFile --region="$RegionGeoJson" --maxzoom=$MaxZoom --overfetch=0.05
    } else {
        & $PmtilesExe extract $SourceUrl $outFile --bbox="$bboxStr" --maxzoom=$MaxZoom --overfetch=0.05
    }

    if (Test-Path $outFile) {
        $reg.sizeBytes = (Get-Item $outFile).Length
        $mb = [math]::Round($reg.sizeBytes / 1MB, 2)
        Write-Host "✅ Generado $($reg.file) ($mb MB)" -ForegroundColor Green
    }
}

$manifest.updatedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$manifest | ConvertTo-Json -Depth 5 | Set-Content -Path $ManifestPath -Encoding UTF8

Write-Host "`n==========================================================" -ForegroundColor Cyan
Write-Host " LISTO: Sube la carpeta completa:" -ForegroundColor White
Write-Host "   $OutDir" -ForegroundColor Yellow
Write-Host " a tu hosting en:" -ForegroundColor White
Write-Host "   public_html/maps/  (https://cervezasfinas.com/maps/)" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Cyan
