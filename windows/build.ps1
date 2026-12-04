param([string] $WebView2Package)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$web = Join-Path $project 'web'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$output = Join-Path $project 'SWAGlass.exe'
$sdkVersion = '1.0.4370.26'

if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'The Windows .NET Framework compiler was not found.'
}
if (!(Test-Path -LiteralPath (Join-Path $web 'index.html') -PathType Leaf)) {
    throw 'The shared SWAGlass web application is missing.'
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$scratch = Join-Path $tempRoot ('SWAGlass-build-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $scratch

try {
    if (!$WebView2Package) {
        $packageName = "microsoft.web.webview2.$sdkVersion.nupkg"
        $cachedPackage = Join-Path $env:USERPROFILE ".nuget\packages\microsoft.web.webview2\$sdkVersion\$packageName"
        if (Test-Path -LiteralPath $cachedPackage -PathType Leaf) {
            $WebView2Package = $cachedPackage
        } else {
            $WebView2Package = Join-Path $scratch $packageName
            $uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/$packageName"
            try {
                Invoke-WebRequest -Uri $uri -OutFile $WebView2Package -UseBasicParsing -TimeoutSec 25
            } catch {
                $node = Get-Command node.exe -ErrorAction SilentlyContinue
                if (!$node) { throw }
                @'
const [url, output] = process.argv.slice(2);
fetch(url, { signal: AbortSignal.timeout(25000) }).then(async response => {
    if (!response.ok) throw Error(response.statusText);
    require("node:fs").writeFileSync(output, Buffer.from(await response.arrayBuffer()));
}).catch(error => { console.error(error); process.exitCode = 1; });
'@ | & $node.Source - $uri $WebView2Package
                if ($LASTEXITCODE -ne 0) { throw 'Unable to retrieve the WebView2 SDK from NuGet.' }
            }
        }
    }

    $sdkEntries = @{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
        'LICENSE.txt' = 'WebView2-LICENSE.txt'
        'NOTICE.txt' = 'WebView2-NOTICE.txt'
    }
    $sdkArchive = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $WebView2Package).Path)
    try {
        foreach ($source in $sdkEntries.Keys) {
            $entry = $sdkArchive.GetEntry($source)
            if (!$entry) { throw "WebView2 package is missing $source" }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $scratch $sdkEntries[$source]))
        }
    } finally {
        $sdkArchive.Dispose()
    }

    $bundle = Join-Path $scratch 'web.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($web, $bundle, [IO.Compression.CompressionLevel]::Optimal, $false)
    $builtExe = Join-Path $scratch 'SWAGlass.exe'
    $options = @(
        '/nologo', '/target:winexe', '/optimize+', '/platform:x64', '/utf8output', '/codepage:65001', "/out:$builtExe"
        '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll'
        "/resource:$bundle,web.zip", "/win32manifest:$(Join-Path $PSScriptRoot 'SWAGlass.manifest')"
    )
    $icon = Join-Path $PSScriptRoot 'SWAGlass.ico'
    if (Test-Path -LiteralPath $icon -PathType Leaf) { $options += "/win32icon:$icon" }
    foreach ($file in $sdkEntries.Values) {
        $path = Join-Path $scratch $file
        $options += "/resource:$path,$file"
        if ($file -match '^Microsoft\.Web\.WebView2\.\w+\.dll$') { $options += "/reference:$path" }
    }

    & $compiler @options (Join-Path $PSScriptRoot 'SWAGlass.cs')
    if ($LASTEXITCODE -ne 0) { throw 'The SWAGlass Windows compilation failed.' }
    Move-Item -LiteralPath $builtExe -Destination $output -Force
    Get-Item -LiteralPath $output
} finally {
    $resolvedScratch = (Resolve-Path -LiteralPath $scratch).Path
    if ($resolvedScratch.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Split-Path -Leaf $resolvedScratch) -match '^SWAGlass-build-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $resolvedScratch -Recurse -Force
    }
}
