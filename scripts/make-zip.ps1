# scripts/make-zip.ps1 — упаковка каталога в zip с разделяемым чтением файлов.
# Compress-Archive падает с sharing violation, если файл спроецирован в память
# другим процессом (индексаторы, AV); здесь файлы открываются с FileShare.ReadWrite.
param(
  [Parameter(Mandatory = $true)][string]$SrcDir,
  [Parameter(Mandatory = $true)][string]$ZipOut
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath $ZipOut) { Remove-Item -LiteralPath $ZipOut -Force }
$fs = [System.IO.File]::Open($ZipOut, 'Create', 'ReadWrite', 'None')
try {
  $zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    $base = (Split-Path $SrcDir -Parent) + '\'
    $files = Get-ChildItem -LiteralPath $SrcDir -Recurse -File
    foreach ($f in $files) {
      $entryName = $f.FullName.Substring($base.Length).Replace('\', '/')
      $entry = $zip.CreateEntry($entryName, [System.IO.Compression.CompressionLevel]::Optimal)
      $es = $entry.Open()
      try {
        $is = [System.IO.File]::Open($f.FullName, 'Open', 'Read', 'ReadWrite')
        try { $is.CopyTo($es) } finally { $is.Dispose() }
      } finally { $es.Dispose() }
    }
  } finally { $zip.Dispose() }
} finally { $fs.Dispose() }
