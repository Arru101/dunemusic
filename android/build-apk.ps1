$ErrorActionPreference = 'Stop'

$jdk = 'C:\Program Files\Java\jdk-17\bin'
$sdk = 'C:\Users\armaa\AppData\Local\Android\Sdk'
$bt  = "$sdk\build-tools\35.0.0"
$jar = "$sdk\platforms\android-36\android.jar"

$root    = Split-Path -Parent $MyInvocation.MyCommand.Path
$projDir = Split-Path -Parent $root
$build   = "$root\build"
$outDir  = "$projDir\public\downloads"

$env:JAVA_HOME = 'C:\Program Files\Java\jdk-17'
$env:PATH = "$jdk;$env:PATH"

if (Test-Path $build) { Remove-Item -Recurse -Force $build }
New-Item -ItemType Directory -Force -Path "$build\compiled", "$build\gen", "$build\classes", "$build\dex", $outDir | Out-Null

Write-Host "1) Compiling Android resources with aapt2..."
& "$bt\aapt2.exe" compile --dir "$root\res" -o "$build\compiled\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "2) Linking resources and generating R.java..."
& "$bt\aapt2.exe" link `
  -I $jar `
  --manifest "$root\AndroidManifest.xml" `
  -o "$build\unsigned-base.apk" `
  --java "$build\gen" `
  --auto-add-overlay `
  "$build\compiled\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "3) Compiling Java sources (JDK 17 -> Java 11 bytecode)..."
$javaFiles = @(Get-ChildItem -Recurse "$root\src", "$build\gen" -Filter '*.java' | ForEach-Object { $_.FullName })
& "$jdk\javac.exe" --release 11 -cp $jar -d "$build\classes" $javaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "4) Converting bytecode to classes.dex with d8..."
$classFiles = @(Get-ChildItem -Recurse "$build\classes" -Filter '*.class' | ForEach-Object { $_.FullName })
& "$bt\d8.bat" --release --min-api 24 --lib $jar --output "$build\dex" $classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "5) Adding classes.dex into APK archive..."
Copy-Item "$build\unsigned-base.apk" "$build\unsigned.apk"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$build\unsigned.apk", 'Update')
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$build\dex\classes.dex", 'classes.dex', [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
$zip.Dispose()

Write-Host "6) Aligning APK with zipalign..."
& "$bt\zipalign.exe" -f -p 4 "$build\unsigned.apk" "$build\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

$keystore = "$root\dune-release.jks"
$ksPass = 'DuneMusic2026Release'
$ksAlias = 'dune-music'

if (-not (Test-Path $keystore)) {
  Write-Host "7) Generating release keystore..."
  & "$jdk\keytool.exe" -genkeypair -v `
    -keystore $keystore `
    -alias $ksAlias `
    -keyalg RSA -keysize 2048 -validity 10000 `
    -storepass $ksPass -keypass $ksPass `
    -dname "CN=Dune Music, OU=App, O=Dune Music, L=Mumbai, S=MH, C=IN"
  if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

$finalApk = "$outDir\dune-music.apk"
Write-Host "8) Signing APK with apksigner (v1+v2+v3)..."
& "$bt\apksigner.bat" sign `
  --ks $keystore `
  --ks-key-alias $ksAlias `
  --ks-pass "pass:$ksPass" `
  --key-pass "pass:$ksPass" `
  --v1-signing-enabled true `
  --v2-signing-enabled true `
  --v3-signing-enabled true `
  --out $finalApk `
  "$build\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }

Write-Host "9) Verifying APK signature..."
& "$bt\apksigner.bat" verify --print-certs $finalApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

$sizeKB = [Math]::Round((Get-Item $finalApk).Length / 1KB, 1)
Write-Host "SUCCESS! Built and signed: $finalApk ($sizeKB KB)"
