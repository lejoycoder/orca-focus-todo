Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
  # 1. Ensure no leftover .orca/ directory exists in repo root (Orca refuses to start worker if present).
  if (Test-Path (Join-Path $repoRoot '.orca')) {
    throw "Found leftover '.orca/' directory in repository root. Remove it before checking or loading the plugin."
  }

  # 2. TypeScript type-checking using Orca plugin typings generated in an isolated temp folder.
  Write-Host '==> [1/4] TypeScript type check (isolated temp typings)...'
  $tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("orca-focus-todo-typecheck-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
  try {
    Copy-Item (Join-Path $repoRoot 'orca-plugin.json') (Join-Path $tempDir 'orca-plugin.json')
    & orca plugin types $tempDir | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw "orca plugin types failed with exit code $LASTEXITCODE"
    }

    $srcGlob = (Join-Path $repoRoot 'src').Replace('\', '/')
    $artGlob = (Join-Path $repoRoot '.github/art').Replace('\', '/')
    $tempTsConfig = @{
      extends = './.orca/types/tsconfig.json'
      include = @($srcGlob, $artGlob)
    } | ConvertTo-Json -Depth 4
    Set-Content -Path (Join-Path $tempDir 'tsconfig.json') -Value $tempTsConfig -Encoding UTF8

    $tscCmd = Get-Command tsc -ErrorAction SilentlyContinue
    if ($tscCmd) {
      & $tscCmd.Source --noEmit -p (Join-Path $tempDir 'tsconfig.json')
    } else {
      & npx --yes -p typescript tsc --noEmit -p (Join-Path $tempDir 'tsconfig.json')
    }
    if ($LASTEXITCODE -ne 0) {
      throw "TypeScript type check failed with exit code $LASTEXITCODE"
    }
  } finally {
    if (Test-Path $tempDir) {
      Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }

  # 3. Plugin manifest & folder validation.
  Write-Host '==> [2/4] Validate Orca plugin manifest...'
  & orca plugin validate .
  if ($LASTEXITCODE -ne 0) {
    throw "orca plugin validate failed with exit code $LASTEXITCODE"
  }

  # 4. Run full automated test suite.
  Write-Host '==> [3/4] Run plugin tests...'
  & orca plugin test .
  if ($LASTEXITCODE -ne 0) {
    throw "orca plugin test failed with exit code $LASTEXITCODE"
  }

  # 5. Re-verify no .orca/ directory was created in repository root.
  Write-Host '==> [4/4] Verify repository root has no .orca/ directory...'
  if (Test-Path (Join-Path $repoRoot '.orca')) {
    throw "'.orca/' directory appeared in repository root during checks."
  }

  Write-Host '==> All checks passed.'
} finally {
  Pop-Location
}
