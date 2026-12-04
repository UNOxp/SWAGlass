param(
    [string]$SdkRoot,
    [string]$JdkRoot
)

$ErrorActionPreference = 'Stop'
$androidRoot = $PSScriptRoot
$projectRoot = Split-Path $androidRoot -Parent
$workspaceRoot = Split-Path $projectRoot -Parent

if (!$SdkRoot) {
    $sdkCandidates = @(
        $env:ANDROID_HOME,
        $env:ANDROID_SDK_ROOT,
        (Join-Path $workspaceRoot 'tools\android-sdk'),
        (Join-Path $env:LOCALAPPDATA 'Android\Sdk')
    )
    $SdkRoot = $sdkCandidates | Where-Object {
        $_ -and (Test-Path -LiteralPath (Join-Path $_ 'build-tools') -PathType Container)
    } | Select-Object -First 1
}
if (!$SdkRoot) {
    throw 'Android SDK not found. Set ANDROID_HOME or pass -SdkRoot.'
}
$SdkRoot = (Resolve-Path -LiteralPath $SdkRoot).Path

if (!$JdkRoot) {
    $jdkCandidates = @($env:JAVA_HOME, 'C:\Program Files\Java\jdk-17')
    $JdkRoot = $jdkCandidates | Where-Object {
        $_ -and (Test-Path -LiteralPath (Join-Path $_ 'bin\javac.exe') -PathType Leaf)
    } | Select-Object -First 1
}
if (!$JdkRoot) {
    $javacOnPath = Get-Command javac.exe -ErrorAction SilentlyContinue
    if ($javacOnPath) {
        $JdkRoot = Split-Path (Split-Path $javacOnPath.Source -Parent) -Parent
    }
}
if (!$JdkRoot) {
    throw 'JDK not found. Set JAVA_HOME or pass -JdkRoot.'
}
$javaBin = Join-Path (Resolve-Path -LiteralPath $JdkRoot).Path 'bin'
$javac = Join-Path $javaBin 'javac.exe'
$java = Join-Path $javaBin 'java.exe'
$keytool = Join-Path $javaBin 'keytool.exe'

$platform = Get-ChildItem -LiteralPath (Join-Path $SdkRoot 'platforms') -Directory |
    Where-Object { $_.Name -match '^android-\d+$' -and [int]$_.Name.Substring(8) -ge 28 } |
    Sort-Object { [int]$_.Name.Substring(8) } -Descending |
    Select-Object -First 1
if (!$platform) {
    throw 'Install Android platform 28 or newer in the Android SDK.'
}
$androidJar = Join-Path $platform.FullName 'android.jar'

$requiredTools = @('aapt.exe', 'zipalign.exe', 'lib\d8.jar', 'lib\apksigner.jar')
$buildTools = Get-ChildItem -LiteralPath (Join-Path $SdkRoot 'build-tools') -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending |
    Where-Object {
        $candidate = $_.FullName
        $missingTools = $requiredTools | Where-Object { !(Test-Path -LiteralPath (Join-Path $candidate $_) -PathType Leaf) }
        !$missingTools
    } | Select-Object -First 1
if (!$buildTools) {
    throw 'Install Android Build Tools 28.0.3 or newer with aapt, D8, zipalign and apksigner.'
}
$aapt = Join-Path $buildTools.FullName 'aapt.exe'
$d8 = Join-Path $buildTools.FullName 'lib\d8.jar'
$zipalign = Join-Path $buildTools.FullName 'zipalign.exe'
$apksigner = Join-Path $buildTools.FullName 'lib\apksigner.jar'

function Invoke-BuildStep {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$(Split-Path $Program -Leaf) failed with exit code $LASTEXITCODE."
    }
}

$sourceWeb = Join-Path $projectRoot 'web'
foreach ($file in @('index.html', 'styles.css', 'optics.js', 'app.js')) {
    if (!(Test-Path -LiteralPath (Join-Path $sourceWeb $file) -PathType Leaf)) {
        throw "Shared SWAGlass file is missing. Expected web/$file."
    }
}
$manifest = Join-Path $androidRoot 'AndroidManifest.xml'
$resources = Join-Path $androidRoot 'res'
$source = Get-ChildItem -LiteralPath (Join-Path $androidRoot 'src') -Recurse -File -Filter '*.java' |
    ForEach-Object FullName
$buildRoot = Join-Path $androidRoot 'build'
New-Item -ItemType Directory -Force -Path $buildRoot | Out-Null
$buildRoot = (Resolve-Path -LiteralPath $buildRoot).Path
$lockPath = Join-Path $buildRoot 'build.lock'
$lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
$scratch = Join-Path $buildRoot ('work-' + [Guid]::NewGuid().ToString('N'))

try {
    $classes = Join-Path $scratch 'classes'
    $dex = Join-Path $scratch 'dex'
    $assets = Join-Path $scratch 'assets'
    $unsigned = Join-Path $scratch 'unsigned.apk'
    $aligned = Join-Path $scratch 'aligned.apk'
    $signed = Join-Path $scratch 'signed.apk'
    New-Item -ItemType Directory -Path $classes, $dex, $assets -Force | Out-Null
    Copy-Item -LiteralPath $sourceWeb -Destination $assets -Recurse

    Invoke-BuildStep $javac (@('-encoding', 'UTF-8', '-source', '8', '-target', '8',
        '-bootclasspath', $androidJar, '-d', $classes) + $source)
    $compiled = Get-ChildItem -LiteralPath $classes -Recurse -File -Filter '*.class' | ForEach-Object FullName
    Invoke-BuildStep $java (@('-cp', $d8, 'com.android.tools.r8.D8', '--min-api', '19',
        '--lib', $androidJar, '--output', $dex) + $compiled)

    Invoke-BuildStep $aapt @('package', '-f', '-M', $manifest, '-S', $resources, '-A', $assets,
        '-I', $androidJar, '-F', $unsigned)
    Push-Location -LiteralPath $dex
    try {
        Invoke-BuildStep $aapt @('add', $unsigned, 'classes.dex')
    } finally {
        Pop-Location
    }
    Invoke-BuildStep $zipalign @('-f', '4', $unsigned, $aligned)

    $keystore = Join-Path $buildRoot 'swaglass-debug.keystore'
    $keyAlias = 'swaglass'
    if (!(Test-Path -LiteralPath $keystore -PathType Leaf)) {
        Invoke-BuildStep $keytool @('-genkeypair', '-keystore', $keystore, '-storetype', 'JKS',
            '-storepass', 'android', '-keypass', 'android', '-alias', $keyAlias,
            '-dname', 'CN=SWAGlass Local Build', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000')
    }
    Invoke-BuildStep $java @('-jar', $apksigner, 'sign', '--ks', $keystore, '--ks-key-alias', $keyAlias,
        '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--out', $signed, $aligned)
    Invoke-BuildStep $java @('-jar', $apksigner, 'verify', $signed)
    Invoke-BuildStep $zipalign @('-c', '4', $signed)
    $output = Join-Path $projectRoot 'SWAGlass.apk'
    Copy-Item -LiteralPath $signed -Destination $output -Force
    Write-Output "Built $output"
} finally {
    try {
        if (Test-Path -LiteralPath $scratch -PathType Container) {
            $resolvedScratch = (Resolve-Path -LiteralPath $scratch).Path
            if ((Split-Path $resolvedScratch -Parent) -eq $buildRoot) {
                Remove-Item -LiteralPath $resolvedScratch -Recurse -Force
            }
        }
    } finally {
        $lock.Dispose()
    }
}
