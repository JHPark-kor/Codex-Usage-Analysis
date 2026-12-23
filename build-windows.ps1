#Requires -Version 7.2
# Run with a Windows Rust toolchain and Node.js on PATH. Does not install the result.
[CmdletBinding()]
param([switch]$BundleOnly)
$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
try {
    if (!$env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR=Join-Path $PSScriptRoot 'src-tauri/target' }
    $env:DASHBOARD_RESOURCE_DIR=[IO.Path]::GetTempPath()
    if (!(Test-Path node_modules/.bin/tauri.cmd)) {
        npm ci --ignore-scripts --no-audit --no-fund
        if ($LASTEXITCODE) { throw 'npm ci failed' }
    }
    if (!$BundleOnly) {
        npm run build
        if ($LASTEXITCODE) { throw 'Web build failed' }
        cargo build --release --manifest-path src-tauri/Cargo.toml --locked --features custom-protocol
        if ($LASTEXITCODE) { throw 'Rust build failed' }
    }
    $release=Join-Path $env:CARGO_TARGET_DIR 'release'
    $resources=@{'../node_modules/pretendard/dist/LICENSE.txt'='licenses/pretendard.txt'}
    $loader=Join-Path $release 'WebView2Loader.dll'
    if (Test-Path -LiteralPath $loader) { $resources[$loader]='WebView2Loader.dll' }
    $file=Join-Path $env:CARGO_TARGET_DIR 'dashboard-bundle.json'
    @{bundle=@{resources=$resources}} | ConvertTo-Json -Depth 6 | Set-Content -Encoding utf8 -LiteralPath $file
    & .\node_modules\.bin\tauri.cmd bundle --ci -b nsis -c $file
    if ($LASTEXITCODE) {throw 'NSIS packaging failed'}
    $version=(Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version
    $setup=Join-Path $release "bundle/nsis/Codex Usage Dashboard_${version}_x64-setup.exe"
    $delivery=Join-Path $PSScriptRoot "outputs/releases/$version"
    [void][IO.Directory]::CreateDirectory($delivery)
    $dest=Join-Path $delivery 'CodexUsageDashboard-Setup.exe'
    Copy-Item -LiteralPath $setup -Destination $dest
    Get-FileHash -LiteralPath $dest -Algorithm SHA256 | Format-List
} finally { Pop-Location }
