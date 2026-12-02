$ErrorActionPreference = "Stop"

$rootDir = "c:\xampp\htdocs\anypc"
$androidDir = "$rootDir\android"
$buildDir = "$androidDir\build"
$sdkDir = "C:\Users\jorge.figallo\AppData\Local\Android\Sdk"
$buildTools = "$sdkDir\build-tools\35.0.0"
$androidJar = "$sdkDir\platforms\android-35\android.jar"
$jdkBin = "C:\java\jdk-21.0.6\bin"
$env:JAVA_HOME = "C:\java\jdk-21.0.6"

Write-Host "========================================================"
Write-Host "  Compilando y Firmando AnyPC.apk v3.11.0 (Android SDK)"
Write-Host "========================================================"

# 1. Preparar directorios limpios
if (Test-Path $buildDir) { Remove-Item $buildDir -Recurse -Force }
New-Item -ItemType Directory -Path "$buildDir\compiled_res", "$buildDir\gen", "$buildDir\classes", "$buildDir\apk_staging\assets\js" -Force | Out-Null
New-Item -ItemType Directory -Path "$androidDir\res\mipmap-xxxhdpi" -Force | Out-Null

# 2. Copiar icono (convertido a PNG real para aapt2) y assets de la interfaz AnyPC
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap("$rootDir\public\app-icon.png")
$bmp.Save("$androidDir\res\mipmap-xxxhdpi\ic_launcher.png", [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Copy-Item "$rootDir\public\index.html" "$buildDir\apk_staging\assets\index.html" -Force
Copy-Item "$rootDir\public\style.css" "$buildDir\apk_staging\assets\style.css" -Force
Copy-Item "$rootDir\public\app.js" "$buildDir\apk_staging\assets\app.js" -Force
Copy-Item "$rootDir\public\manifest.json" "$buildDir\apk_staging\assets\manifest.json" -Force
Copy-Item "$rootDir\public\sw.js" "$buildDir\apk_staging\assets\sw.js" -Force
Copy-Item "$rootDir\public\app-icon.png" "$buildDir\apk_staging\assets\app-icon.png" -Force
Copy-Item "$rootDir\public\favicon.ico" "$buildDir\apk_staging\assets\favicon.ico" -Force
Copy-Item "$rootDir\public\js\*.js" "$buildDir\apk_staging\assets\js\" -Force

# 3. Compilar recursos con aapt2
& "$buildTools\aapt2.exe" compile --dir "$androidDir\res" -o "$buildDir\compiled_res\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

# 4. Enlazar recursos, AndroidManifest.xml y assets con aapt2 link
& "$buildTools\aapt2.exe" link `
    -o "$buildDir\unaligned.apk" `
    -I "$androidJar" `
    --manifest "$androidDir\AndroidManifest.xml" `
    --java "$buildDir\gen" `
    -A "$buildDir\apk_staging\assets" `
    "$buildDir\compiled_res\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# 5. Compilar código Java (MainActivity.java + R.java) a bytecode Java 8
$javaFiles = @(
    "$androidDir\src\com\anypc\enterprise\MainActivity.java",
    "$buildDir\gen\com\anypc\enterprise\R.java"
)
& "$jdkBin\javac.exe" -Xlint:-options -Xlint:-deprecation -encoding UTF-8 -source 1.8 -target 1.8 -bootclasspath "$androidJar" -classpath "$androidJar" -d "$buildDir\classes" $javaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

# 6. Convertir .class a classes.dex con d8
$classFiles = Get-ChildItem "$buildDir\classes" -Recurse -Filter "*.class" | ForEach-Object { $_.FullName }
& "$buildTools\d8.bat" --lib "$androidJar" --output "$buildDir" $classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

# 7. Añadir classes.dex dentro del APK
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$buildDir\unaligned.apk", [System.IO.Compression.ZipArchiveMode]::Update)
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$buildDir\classes.dex", "classes.dex") | Out-Null
$zip.Dispose()

# 8. Alinear APK con zipalign (requerido por Android 11+)
& "$buildTools\zipalign.exe" -p -f 4 "$buildDir\unaligned.apk" "$buildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

# 9. Generar keystore de firma si no existe
$keystore = "$androidDir\anypc-release.keystore"
if (-not (Test-Path $keystore)) {
    & "$jdkBin\keytool.exe" -genkeypair -v `
        -keystore $keystore `
        -alias anypc_key `
        -keyalg RSA `
        -keysize 2048 `
        -validity 10000 `
        -storepass anypc2026 `
        -keypass anypc2026 `
        -dname "CN=AnyPC Enterprise, OU=RemoteDesktop, O=AnyPC, L=Lima, S=Lima, C=PE"
}

# 10. Firmar el APK con apksigner (Esquemas v1, v2 y v3 para Android 7 a Android 15)
$finalApk = "$rootDir\AnyPC.apk"
& "$buildTools\apksigner.bat" sign `
    --ks $keystore `
    --ks-key-alias anypc_key `
    --ks-pass pass:anypc2026 `
    --key-pass pass:anypc2026 `
    --out $finalApk `
    "$buildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

# 11. Copiar a public/ y landing/downloads/
Copy-Item $finalApk "$rootDir\public\AnyPC.apk" -Force
Copy-Item $finalApk "$rootDir\landing\downloads\AnyPC.apk" -Force

# Limpiar carpeta temporal de compilación
Remove-Item $buildDir -Recurse -Force

$apkSize = [math]::Round((Get-Item $finalApk).Length / 1KB)
$apkHash = (Get-FileHash $finalApk -Algorithm SHA256).Hash
Write-Host "[EXITO] AnyPC.apk compilado y firmado (${apkSize} KB) | SHA256: $apkHash"
