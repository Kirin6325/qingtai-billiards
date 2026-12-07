param(
    [string]$Sdk = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'CueRoomBuild\sdk' }),
    [string]$Jdk = $(if (Test-Path -LiteralPath 'D:\jdk-17\bin\javac.exe') { 'D:\jdk-17' } else { $env:JAVA_HOME })
)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'app'
[xml]$manifest = Get-Content -Raw -LiteralPath (Join-Path $source 'AndroidManifest.xml')
$version = $manifest.DocumentElement.GetAttribute('versionName', 'http://schemas.android.com/apk/res/android')
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'The manifest must contain a numeric versionName such as 0.2.0.' }
$apk = "Qingtai-$version.apk"
$cache = Join-Path $env:LOCALAPPDATA 'CueRoomBuild'
$stage = Join-Path $cache ("work-" + [Guid]::NewGuid().ToString('N'))
$androidJar = @((Join-Path $Sdk 'platforms\android-35\android.jar'), (Join-Path $Sdk 'android-35\android.jar')) |
    Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
$buildTools = @((Join-Path $Sdk 'build-tools\35.0.0'), (Join-Path $Sdk 'android-15')) |
    Where-Object { Test-Path -LiteralPath (Join-Path $_ 'aapt2.exe') } | Select-Object -First 1
if (!$androidJar -or !$buildTools) { throw 'Android SDK Platform 35 and Build Tools 35.0.0 are required. Pass their SDK root as -Sdk.' }
if (!$Jdk) { throw 'Set JAVA_HOME or pass a JDK 17 installation as -Jdk.' }
$java = Join-Path $Jdk 'bin\java.exe'
$javac = Join-Path $Jdk 'bin\javac.exe'
$keytool = Join-Path $Jdk 'bin\keytool.exe'
if (!(Test-Path -LiteralPath $javac)) { throw 'Pass a JDK 17 installation as -Jdk.' }

function Invoke-BuildTool {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE" }
}

New-Item -ItemType Directory -Path $stage,(Join-Path $stage 'classes'),(Join-Path $stage 'dex') -Force | Out-Null
Copy-Item -Path (Join-Path $source '*') -Destination $stage -Recurse -Force
Push-Location -LiteralPath $stage
try {
    $aapt = Join-Path $buildTools 'aapt2.exe'
    Invoke-BuildTool $aapt @('compile','--dir','res','-o','resources.zip')
    Invoke-BuildTool $aapt @('link','-I',$androidJar,'--manifest','AndroidManifest.xml','-A','assets','-o','unsigned.apk','resources.zip')

    $sources = Get-ChildItem -LiteralPath 'java' -Recurse -Filter '*.java' | Select-Object -ExpandProperty FullName
    Invoke-BuildTool $javac (@('--release','8','-encoding','UTF-8','-classpath',$androidJar,'-d','classes') + $sources)
    $classes = Get-ChildItem -LiteralPath 'classes' -Recurse -Filter '*.class' | Select-Object -ExpandProperty FullName
    Invoke-BuildTool $java (@('-cp',(Join-Path $buildTools 'lib\d8.jar'),'com.android.tools.r8.D8','--lib',$androidJar,'--min-api','24','--output','dex') + $classes)

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::Open((Join-Path $stage 'unsigned.apk'), [IO.Compression.ZipArchiveMode]::Update)
    try {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $stage 'dex\classes.dex'), 'classes.dex') | Out-Null
    } finally { $archive.Dispose() }
    Invoke-BuildTool (Join-Path $buildTools 'zipalign.exe') @('-f','4','unsigned.apk','aligned.apk')

    $key = Join-Path $cache 'qingtai-test.p12'
    if (!(Test-Path -LiteralPath $key)) {
        Invoke-BuildTool $keytool @('-genkeypair','-storetype','PKCS12','-keystore',$key,'-storepass','android',
            '-alias','qingtai','-dname','CN=Qingtai Local Build','-keyalg','RSA','-keysize','2048','-validity','10000')
    }
    $signer = Join-Path $buildTools 'lib\apksigner.jar'
    Invoke-BuildTool $java @('-jar',$signer,'sign','--ks',$key,'--ks-pass','pass:android','--out',$apk,'aligned.apk')
    Invoke-BuildTool $java @('-jar',$signer,'verify','--verbose',$apk)
    Invoke-BuildTool (Join-Path $buildTools 'zipalign.exe') @('-c','4',$apk)
    $dist = Join-Path $PSScriptRoot 'dist'
    New-Item -ItemType Directory -Path $dist -Force | Out-Null
    Copy-Item -LiteralPath $apk -Destination $dist -Force
    Get-Item -LiteralPath (Join-Path $dist $apk) | Select-Object FullName,Length
} finally {
    Pop-Location
    $resolvedCache = (Resolve-Path -LiteralPath $cache).ProviderPath.TrimEnd('\') + '\'
    $resolvedStage = (Resolve-Path -LiteralPath $stage).ProviderPath
    if ($resolvedStage.StartsWith($resolvedCache, [StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $resolvedStage -Recurse -Force
    }
}
