$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$stage = Join-Path $PSScriptRoot 'dist/package'
$app = Join-Path $stage 'app'
$plugin = Join-Path $stage 'plugin'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item $plugin -ItemType Directory -Force | Out-Null
foreach ($project in 'setup/Setup.csproj','usage-window/UsageWindow.csproj') {
    dotnet publish $project -c Release -r win-x64 --self-contained true -p:DebugType=None -p:DebugSymbols=false -o $app -v:q
    if ($LASTEXITCODE) { throw "Publish failed: $project" }
}
Copy-Item openai-rotation/gui $plugin -Recurse
Copy-Item openai-rotation/*.js,openai-rotation/package.json $plugin
Copy-Item README.md $stage
Copy-Item docs $stage -Recurse
foreach ($action in 'Install','Uninstall') {
    @(
        '@echo off'
        ('"%~dp0app\Setup.exe" ' + $action.ToLowerInvariant())
        'set "result=%errorlevel%"'
        'pause'
        'exit /b %result%'
    ) | Set-Content "$stage/$action.cmd" -Encoding ASCII
}
$cache = if ($env:NUGET_PACKAGES) { $env:NUGET_PACKAGES } else { "$HOME/.nuget/packages" }
$runtime = (Get-Content "$app/UsageWindow.runtimeconfig.json" -Raw | ConvertFrom-Json).runtimeOptions.includedFrameworks[0].version
$webview = ([xml](Get-Content usage-window/UsageWindow.csproj -Raw)).Project.ItemGroup.PackageReference.Version
Copy-Item "$cache/microsoft.web.webview2/$webview/LICENSE.txt" "$app/WebView2-LICENSE.txt"
Copy-Item "$cache/microsoft.windowsdesktop.app.runtime.win-x64/$runtime/LICENSE" "$app/Desktop-LICENSE.txt"
Copy-Item "$cache/microsoft.netcore.app.runtime.win-x64/$runtime/*.txt" $app -Exclude '*.versions.txt'
dotnet run --project setup-check/Checks.csproj -c Release -- $app
if ($LASTEXITCODE) { throw 'Setup tests failed' }
$zip = Join-Path $PSScriptRoot 'dist/OpenCode-ChatGPT-Rotation-win-x64.zip'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $zip) { Remove-Item $zip }
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip)
$sha = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
"$sha  $(Split-Path $zip -Leaf)" | Set-Content "$zip.sha256" -Encoding ASCII
