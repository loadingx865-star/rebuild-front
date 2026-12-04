param(
  [string]$OutputDirectory = 'release'
)

$ErrorActionPreference = 'Stop'

$workspace = Split-Path -Parent $PSScriptRoot
$releaseRoot = Join-Path $workspace $OutputDirectory
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$packageName = 'realtime-dashboard-offline-source-' + $stamp
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) $packageName
$stageRoot = Join-Path $tempRoot $packageName
$zipPath = Join-Path $releaseRoot ($packageName + '.zip')

New-Item -ItemType Directory -Force -Path $stageRoot, $releaseRoot | Out-Null

$files = @(
  '.env.production',
  '.editorconfig',
  '.gitattributes',
  '.prettierignore',
  '.prettierrc',
  'README.md',
  'eslint.config.js',
  'index.html',
  'nginx.conf',
  'package.json',
  'pnpm-lock.yaml',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
  'vite.config.ts',
  'scripts/package-production-source.ps1',
  'server.cjs'
)

$directories = @(
  'docs/backend-api',
  'public',
  'src',
  'dist'
)

foreach ($relativePath in $files) {
  $sourcePath = Join-Path $workspace $relativePath
  if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
    throw "Required source file is missing: $relativePath"
  }
  $destinationPath = Join-Path $stageRoot $relativePath
  $destinationParent = Split-Path -Parent $destinationPath
  New-Item -ItemType Directory -Force -Path $destinationParent | Out-Null
  Copy-Item -LiteralPath $sourcePath -Destination $destinationPath -Force
}

foreach ($relativePath in $directories) {
  $sourcePath = Join-Path $workspace $relativePath
  if (-not (Test-Path -LiteralPath $sourcePath -PathType Container)) {
    throw "Required source directory is missing: $relativePath"
  }
  $destinationPath = Join-Path $stageRoot $relativePath
  $destinationParent = Split-Path -Parent $destinationPath
  New-Item -ItemType Directory -Force -Path $destinationParent | Out-Null
  Copy-Item -LiteralPath $sourcePath -Destination $destinationPath -Recurse -Force
}

Get-ChildItem -LiteralPath $stageRoot -Recurse -Force -File |
  Where-Object { $_.Name -like '._*' -or $_.Name -eq '.DS_Store' } |
  Remove-Item -Force

$manifest = @(
  'Delivery type: source package (no Docker image)'
  'Offline runtime: /opt/node-current/bin/node server.cjs'
  'Listen: 0.0.0.0:8080 (browse via http://<bastion-ip>:8080/)'
  'Source rebuild (optional): pnpm install --frozen-lockfile && pnpm build'
  'Production API mode: .env.production'
  'Backend proxy: server.cjs or nginx.conf -> 192.0.2.171:8080'
  'Interface docs: docs/backend-api/'
  'Excluded: node_modules, .env.local, .tmp, Docker files, mock-server'
  'Included build artifact: dist/ (offline deployment; no npm download required)'
)
Set-Content -LiteralPath (Join-Path $stageRoot 'SOURCE_PACKAGE_MANIFEST.txt') -Value $manifest -Encoding utf8

if (Test-Path -LiteralPath $zipPath) {
  throw "Output already exists: $zipPath"
}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  Get-ChildItem -LiteralPath $stageRoot -Recurse -Force -File | ForEach-Object {
    $entryName = $_.FullName.Substring($stageRoot.Length + 1).Replace('\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $archive,
      $_.FullName,
      $entryName,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
} finally {
  $archive.Dispose()
}
Remove-Item -LiteralPath $tempRoot -Recurse -Force

$hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
Write-Output "Created: $zipPath"
Write-Output "SHA256: $hash"






