# scripts/setup-server.ps1
# Automates Phase 5 of the Courtside Migration Guide (v1 -> v2)

$rootDir = Get-Location
$serverDir = Join-Path $rootDir "courtside-server"
$edgeFunctionsSrc = Join-Path $rootDir "edge-functions"

Write-Host "--- Courtside Server Setup ---" -ForegroundColor Cyan

# 1. Create and Init
if (!(Test-Path $serverDir)) {
    New-Item -ItemType Directory -Path $serverDir
    Write-Host "Created $serverDir"
}

Set-Location $serverDir
if (!(Test-Path "supabase")) {
    Write-Host "Initializing Supabase project..."
    supabase init
}

# 2. Function Scaffolds
$functions = @("send-otp", "verify-otp", "create-booking", "create-venue", "get-availability", "get-price-quote")

foreach ($fn in $functions) {
    if (!(Test-Path "supabase/functions/$fn")) {
        Write-Host "Creating function scaffold: $fn"
        supabase functions new $fn
    }
}

# 3. Copy Shared Utilities
$sharedTargetDir = Join-Path $serverDir "supabase/functions/_shared"
if (!(Test-Path $sharedTargetDir)) {
    New-Item -ItemType Directory -Path $sharedTargetDir
}
Copy-Item (Join-Path $edgeFunctionsSrc "_shared.ts") (Join-Path $sharedTargetDir "utils.ts") -Force
Write-Host "Copied shared utils to supabase/functions/_shared/utils.ts"

# 4. Copy Function Code
foreach ($fn in $functions) {
    $srcFile = Join-Path $edgeFunctionsSrc "$fn.ts"
    $destFile = Join-Path $serverDir "supabase/functions/$fn/index.ts"
    
    if (Test-Path $srcFile) {
        Copy-Item $srcFile $destFile -Force
        Write-Host "Syncing $fn -> $destFile"
    } else {
        Write-Warning "Source file not found: $srcFile"
    }
}

Write-Host "`nSetup complete! Next steps:" -ForegroundColor Green
Write-Host "1. cd courtside-server"
Write-Host "2. supabase login"
Write-Host "3. supabase link --project-ref YOUR-PROJECT-REF"
Write-Host "4. supabase functions deploy <function-name>"

Set-Location $rootDir
