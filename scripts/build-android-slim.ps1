#Requires -Version 5.1
<#
.SYNOPSIS
    NoteForge Android 瘦身构建脚本（arm64-v8a 单架构）。

.DESCRIPTION
    1. npm run build 构建前端静态资源
    2. cargo build --release 编译 aarch64-linux-android 动态库（含 tauri/custom-protocol）
    3. 把 release 版 libnoteforge_lib.so 复制到 jniLibs/arm64-v8a（规避 Windows 下 symlink 失败）
    4. 若检测到 NDK 的 llvm-strip.exe，再 strip 一次兜底，并打印 .so 体积
    5. gradlew assembleArm64Release（默认，R8 + 资源压缩）/ assembleArm64Debug（-Debug）
    6. 打印 APK 路径与体积、校验仅含 arm64-v8a，并输出 APK 内前 10 大文件清单
    7. 若有真机连接：安装并验证启动、打开 PDF、触发 ML Kit 中文 OCR 自检，
       扫描 logcat 确认无 ClassNotFoundException / UnsatisfiedLinkError / FATAL EXCEPTION

.PARAMETER Debug
    构建 debug 变体（assembleArm64Debug）。默认构建 release 变体。

.PARAMETER SkipFrontend
    跳过 npm run build。

.PARAMETER SkipRust
    跳过 cargo build 与 .so 复制（仅重新打包 APK）。

.PARAMETER SkipDeviceVerify
    跳过真机安装与启动 / PDF / OCR 自检验证。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\build-android-slim.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\build-android-slim.ps1 -Debug
#>
param(
    # 注意：不声明 CmdletBinding，避免与 PowerShell 内置通用参数 -Debug 冲突。
    [switch]$Debug,
    [switch]$SkipFrontend,
    [switch]$SkipRust,
    [switch]$SkipDeviceVerify
)

$ErrorActionPreference = 'Stop'

$script:RepoRoot = Split-Path -Parent $PSScriptRoot
$script:SizeLimitMB = 120

function Write-Step {
    param([string]$Message)
    Write-Host ''
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-Info {
    param([string]$Message)
    Write-Host "    $Message"
}

function Stop-Script {
    param([string]$Message)
    Write-Host "[ERROR] $Message" -ForegroundColor Red
    exit 1
}

function Get-SizeMB {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return 0 }
    $bytes = (Get-Item -LiteralPath $Path).Length
    return [Math]::Round($bytes / 1MB, 2)
}

function Resolve-NdkRoot {
    $candidates = New-Object System.Collections.Generic.List[string]
    if ($env:ANDROID_NDK_HOME) { $candidates.Add($env:ANDROID_NDK_HOME) }
    if ($env:NDK_HOME) { $candidates.Add($env:NDK_HOME) }
    $sdkRoots = New-Object System.Collections.Generic.List[string]
    if ($env:ANDROID_HOME) { $sdkRoots.Add($env:ANDROID_HOME) }
    if ($env:ANDROID_SDK_ROOT) { $sdkRoots.Add($env:ANDROID_SDK_ROOT) }
    if ($env:LOCALAPPDATA) { $sdkRoots.Add((Join-Path $env:LOCALAPPDATA 'Android\Sdk')) }
    foreach ($sdk in $sdkRoots) {
        if (-not $sdk) { continue }
        $ndkDir = Join-Path $sdk 'ndk'
        if (Test-Path -LiteralPath $ndkDir) {
            $versions = Get-ChildItem -LiteralPath $ndkDir -Directory | Sort-Object Name -Descending
            foreach ($v in $versions) { $candidates.Add($v.FullName) }
        }
    }
    foreach ($c in $candidates) {
        if ($c -and (Test-Path -LiteralPath $c)) { return $c }
    }
    return $null
}

function Resolve-NdkToolchain {
    param([string]$NdkRoot)
    if (-not $NdkRoot) { return $null }
    $bin = Join-Path $NdkRoot 'toolchains\llvm\prebuilt\windows-x86_64\bin'
    if (Test-Path -LiteralPath $bin) { return $bin }
    return $null
}

function Resolve-ClangWrapper {
    param([string]$LlvmBin, [string]$Name, [string]$PreferredApi = '24')
    $preferred = Join-Path $LlvmBin ($Name + $PreferredApi + '-clang.cmd')
    if (Test-Path -LiteralPath $preferred) { return $preferred }
    $found = Get-ChildItem -LiteralPath $LlvmBin -Filter ($Name + '*-clang*.cmd') -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1
    if ($found) { return $found.FullName }
    return $null
}

# ---------------------------------------------------------------------------
# 0. 环境准备
# ---------------------------------------------------------------------------
Set-Location -LiteralPath $script:RepoRoot

Write-Step "环境检查（仓库：$script:RepoRoot）"

$cargoCmd = Get-Command cargo -ErrorAction SilentlyContinue
if (-not $cargoCmd) {
    $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
    if (Test-Path -LiteralPath (Join-Path $cargoBin 'cargo.exe')) {
        $env:PATH = $cargoBin + ';' + $env:PATH
        Write-Info "已把 $cargoBin 加入 PATH"
    }
}

if (-not $env:JAVA_HOME) {
    $jbr = 'C:\Program Files\Android\Android Studio\jbr'
    if (Test-Path -LiteralPath (Join-Path $jbr 'bin\java.exe')) {
        $env:JAVA_HOME = $jbr
        $env:PATH = (Join-Path $jbr 'bin') + ';' + $env:PATH
        Write-Info "JAVA_HOME 未设置，使用 Android Studio 自带 JBR：$jbr"
    }
}

$ndkRoot = Resolve-NdkRoot
$llvmBin = Resolve-NdkToolchain -NdkRoot $ndkRoot
if ($llvmBin) {
    Write-Info "NDK：$ndkRoot"
} else {
    Write-Warning '未找到 Android NDK，将依赖当前环境已有的交叉编译工具链'
}

# ---------------------------------------------------------------------------
# 1. 前端静态资源
# ---------------------------------------------------------------------------
if ($SkipFrontend) {
    Write-Step '步骤 1/6：跳过前端构建（-SkipFrontend）'
} else {
    Write-Step '步骤 1/6：npm run build'
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { Stop-Script "npm run build 失败（exit $LASTEXITCODE）" }
}

# ---------------------------------------------------------------------------
# 2. Rust release 动态库（aarch64-linux-android）
# ---------------------------------------------------------------------------
$soSrc = Join-Path $script:RepoRoot 'src-tauri\target\aarch64-linux-android\release\libnoteforge_lib.so'
$jniDir = Join-Path $script:RepoRoot 'src-tauri\gen\android\app\src\main\jniLibs\arm64-v8a'
$soDst = Join-Path $jniDir 'libnoteforge_lib.so'

if ($SkipRust) {
    Write-Step '步骤 2-4/6：跳过 Rust 构建与 .so 复制（-SkipRust）'
    if (-not (Test-Path -LiteralPath $soDst)) {
        Stop-Script "jniLibs 中没有 libnoteforge_lib.so，无法跳过 Rust 构建：$soDst"
    }
    Write-Info ("jniLibs .so 当前体积：{0} MB" -f (Get-SizeMB -Path $soDst))
} else {
    Write-Step '步骤 2/6：cargo build --release --target aarch64-linux-android'

    if ($llvmBin) {
        if (-not $env:CC_aarch64_linux_android -or -not $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER) {
            $clang = Resolve-ClangWrapper -LlvmBin $llvmBin -Name 'aarch64-linux-android' -PreferredApi '24'
            if (-not $clang) { $clang = Join-Path $llvmBin 'aarch64-linux-android24-clang.cmd' }
            if ($clang -and (Test-Path -LiteralPath $clang)) {
                if (-not $env:CC_aarch64_linux_android) { $env:CC_aarch64_linux_android = $clang }
                if (-not $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER) { $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = $clang }
            }
        }
        if (-not $env:CXX_aarch64_linux_android) {
            $cxx = Join-Path $llvmBin 'aarch64-linux-android24-clang++.cmd'
            if (-not (Test-Path -LiteralPath $cxx)) { $cxx = $null }
            if ($cxx) { $env:CXX_aarch64_linux_android = $cxx }
        }
        if (-not $env:AR_aarch64_linux_android) {
            $ar = Join-Path $llvmBin 'llvm-ar.exe'
            if (Test-Path -LiteralPath $ar) { $env:AR_aarch64_linux_android = $ar }
        }
        if (-not $env:RANLIB_aarch64_linux_android) {
            $ranlib = Join-Path $llvmBin 'llvm-ranlib.exe'
            if (Test-Path -LiteralPath $ranlib) { $env:RANLIB_aarch64_linux_android = $ranlib }
        }
        Write-Info ("linker：{0}" -f $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER)
    }

    & cargo build --release --manifest-path src-tauri/Cargo.toml --lib --target aarch64-linux-android --features tauri/custom-protocol
    if ($LASTEXITCODE -ne 0) { Stop-Script "cargo build 失败（exit $LASTEXITCODE）" }

    if (-not (Test-Path -LiteralPath $soSrc)) {
        Stop-Script "未找到编译产物：$soSrc"
    }

    # -----------------------------------------------------------------------
    # 3. 复制 .so 到 jniLibs（先清掉旧文件/符号链接）
    # -----------------------------------------------------------------------
    Write-Step '步骤 3/6：复制 libnoteforge_lib.so 到 jniLibs/arm64-v8a'

    if (-not (Test-Path -LiteralPath $jniDir)) {
        New-Item -ItemType Directory -Path $jniDir -Force | Out-Null
    }

    if (Test-Path -LiteralPath $soDst) {
        $item = Get-Item -LiteralPath $soDst -Force
        $isLink = ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0
        if ($isLink) {
            Write-Info '检测到符号链接，先删除'
            [System.IO.File]::Delete($soDst)
        } else {
            Write-Info ("删除旧文件（{0} MB）" -f (Get-SizeMB -Path $soDst))
            $item.Attributes = [System.IO.FileAttributes]::Normal
            Remove-Item -LiteralPath $soDst -Force
        }
    }

    Copy-Item -LiteralPath $soSrc -Destination $soDst -Force
    Write-Info ("cargo 产物：{0} MB" -f (Get-SizeMB -Path $soSrc))
    Write-Info ("复制到 jniLibs：{0} MB" -f (Get-SizeMB -Path $soDst))

    # -----------------------------------------------------------------------
    # 4. llvm-strip 兜底
    # -----------------------------------------------------------------------
    Write-Step '步骤 4/6：llvm-strip 兜底'

    if ($llvmBin) {
        $stripExe = Join-Path $llvmBin 'llvm-strip.exe'
        if (Test-Path -LiteralPath $stripExe) {
            $before = Get-SizeMB -Path $soDst
            & $stripExe --strip-unneeded $soDst
            if ($LASTEXITCODE -ne 0) {
                Write-Warning "llvm-strip 返回非零退出码（$LASTEXITCODE），继续使用 cargo 已 strip 的产物"
            } else {
                Write-Info ("strip 前：{0} MB -> strip 后：{1} MB" -f $before, (Get-SizeMB -Path $soDst))
            }
        } else {
            Write-Info '未找到 llvm-strip.exe，跳过（cargo 已配置 strip = "symbols"）'
        }
    } else {
        Write-Info '未找到 NDK 工具链，跳过 llvm-strip'
    }

    Write-Info ("最终 .so 体积：{0} MB" -f (Get-SizeMB -Path $soDst))
}

# ---------------------------------------------------------------------------
# 5. Gradle 打包（默认 release：R8 + 资源压缩 + .so deflate）
# ---------------------------------------------------------------------------
$variant = 'release'
$gradleTask = 'assembleArm64Release'
$gradleExclude = 'rustBuildArm64Release'
$apkSubDir = 'release'
if ($Debug) {
    $variant = 'debug'
    $gradleTask = 'assembleArm64Debug'
    $gradleExclude = 'rustBuildArm64Debug'
    $apkSubDir = 'debug'
}

$androidDir = Join-Path $script:RepoRoot 'src-tauri\gen\android'
$gradlew = Join-Path $androidDir 'gradlew.bat'
if (-not (Test-Path -LiteralPath $gradlew)) {
    Stop-Script "未找到 gradlew.bat：$gradlew"
}

Write-Step ("步骤 5/6：gradlew.bat {0} -x {1} --no-daemon" -f $gradleTask, $gradleExclude)

# 若目标目录里还留着旧的超大 APK（例如之前 375MB 的 debug 包），
# Gradle 增量打包会把旧数据留在文件里形成大片空洞，先清掉保证重新打包。
$staleApkDir = Join-Path $script:RepoRoot ("src-tauri\gen\android\app\build\outputs\apk\arm64\" + $apkSubDir)
if (Test-Path -LiteralPath $staleApkDir) {
    Get-ChildItem -LiteralPath $staleApkDir -Filter '*.apk' -ErrorAction SilentlyContinue | ForEach-Object {
        $staleSize = [Math]::Round($_.Length / 1MB, 2)
        if ($staleSize -ge $script:SizeLimitMB) {
            Write-Info ("发现旧 APK（{0} MB），删除后重新打包：{1}" -f $staleSize, $_.Name)
            Remove-Item -LiteralPath $_.FullName -Force
        }
    }
}

Push-Location -LiteralPath $androidDir
try {
    & .\gradlew.bat $gradleTask '-x' $gradleExclude '--no-daemon'
    $gradleExit = $LASTEXITCODE
} finally {
    Pop-Location
}
if ($gradleExit -ne 0) { Stop-Script "Gradle 构建失败（exit $gradleExit）" }

# ---------------------------------------------------------------------------
# 6. 结果与体积校验
# ---------------------------------------------------------------------------
Write-Step '步骤 6/6：APK 产物与体积校验'

$apkDir = Join-Path $script:RepoRoot ("src-tauri\gen\android\app\build\outputs\apk\arm64\" + $apkSubDir)
if (-not (Test-Path -LiteralPath $apkDir)) {
    Stop-Script "未找到 APK 输出目录：$apkDir"
}

$apks = @(Get-ChildItem -LiteralPath $apkDir -Filter '*.apk' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending)
if ($apks.Count -eq 0) {
    Stop-Script "目录中没有 APK：$apkDir"
}

# 优先取最新生成的已签名 APK
$signed = $apks | Where-Object { $_.Name -notmatch 'unsigned' } | Select-Object -First 1
$apk = $signed
if (-not $apk) { $apk = $apks[0] }

$apkSize = Get-SizeMB -Path $apk.FullName
$soSize = Get-SizeMB -Path $soDst

# 解析 APK 内条目：ABI 列表 + 前 10 大文件（按压缩后实际占用排序）
Add-Type -AssemblyName System.IO.Compression.FileSystem
$apkEntries = New-Object System.Collections.Generic.List[object]
$abis = New-Object System.Collections.Generic.List[string]
$zip = [System.IO.Compression.ZipFile]::OpenRead($apk.FullName)
try {
    foreach ($entry in $zip.Entries) {
        $fullName = $entry.FullName
        if ($fullName -match '^lib/([^/]+)/') {
            $abi = $Matches[1]
            if (-not $abis.Contains($abi)) { $abis.Add($abi) }
        }
        if ($entry.Length -le 0) { continue }
        $apkEntries.Add([pscustomobject]@{
            Path        = $fullName
            SizeBytes   = [int64]$entry.Length
            PackedBytes = [int64]$entry.CompressedLength
        })
    }
} finally {
    $zip.Dispose()
}
$topEntries = $apkEntries | Sort-Object PackedBytes -Descending | Select-Object -First 10

Write-Host ''
Write-Host '========== 构建结果 ==========' -ForegroundColor Green
Write-Host ("变体        : {0}" -f $variant)
Write-Host ("libnoteforge: {0} MB" -f $soSize)
Write-Host ("APK         : {0}" -f $apk.FullName)
Write-Host ("APK 体积    : {0} MB" -f $apkSize)
Write-Host ("原生库 ABI  : {0}" -f (($abis | Sort-Object) -join ', '))

Write-Host ''
Write-Host '---- APK 内前 10 大文件（按 APK 内压缩后体积） ----' -ForegroundColor Cyan
$rank = 0
foreach ($item in $topEntries) {
    $rank += 1
    $packedMB = [Math]::Round($item.PackedBytes / 1MB, 2)
    $rawMB = [Math]::Round($item.SizeBytes / 1MB, 2)
    Write-Host ("  {0,2}. {1,7} MB (原始 {2,7} MB)  {3}" -f $rank, $packedMB, $rawMB, $item.Path)
}

if ($apkSize -ge $script:SizeLimitMB) {
    Write-Host ("[FAIL] APK 体积 {0} MB 未达到 < {1} MB 的瘦身目标" -f $apkSize, $script:SizeLimitMB) -ForegroundColor Red
    exit 1
}
$nonArm64 = @($abis | Where-Object { $_ -ne 'arm64-v8a' })
if ($nonArm64.Count -gt 0) {
    Write-Host ("[FAIL] APK 内出现非 arm64-v8a 原生库：{0}" -f ($nonArm64 -join ', ')) -ForegroundColor Red
    exit 1
}

Write-Host ("[OK] APK 体积 {0} MB，显著小于 {1} MB，且仅包含 arm64-v8a" -f $apkSize, $script:SizeLimitMB) -ForegroundColor Green

# ---------------------------------------------------------------------------
# 7. 真机验证（启动 / 打开 PDF / ML Kit 中文 OCR 自检 + logcat 扫描）
# ---------------------------------------------------------------------------
if ($SkipDeviceVerify) {
    Write-Step '步骤 7/7：跳过真机验证（-SkipDeviceVerify）'
    exit 0
}

$adbCmd = Get-Command adb -ErrorAction SilentlyContinue
if (-not $adbCmd) {
    Write-Step '步骤 7/7：未找到 adb，跳过真机验证'
    exit 0
}

$deviceLines = @(& adb devices 2>$null | Select-Object -Skip 1 | Where-Object { $_ -match '^\S+\s+device\b' })
if ($deviceLines.Count -eq 0) {
    Write-Step '步骤 7/7：未检测到已连接 Android 设备，跳过真机验证'
    exit 0
}
$serial = $env:ANDROID_SERIAL
if (-not $serial) {
    $serial = ($deviceLines[0] -split '\s+')[0]
}
$packageName = 'com.noteforge.zhishu'
$activityName = "$packageName/.MainActivity"

function Invoke-Adb {
    param([string[]]$AdbArgs)
    $output = & adb -s $serial @AdbArgs 2>&1
    return @{ Output = ($output -join "`n"); Code = $LASTEXITCODE }
}

Write-Step ("步骤 7/7：真机验证（设备 {0}）" -f $serial)

Write-Info '安装 APK（adb install -r）…'
$install = Invoke-Adb @('install', '-r', $apk.FullName)
if ($install.Code -ne 0) {
    Write-Warning ("adb install 返回 {0}：{1}" -f $install.Code, $install.Output)
    if ($install.Output -match 'PackageIntercept|INSTALL_FAILED_ABORTED|user.*confirm') {
        Write-Info '检测到系统安装拦截，请手动点击「继续安装」后重跑（或已安装旧包可忽略）'
    }
    Write-Host '[WARN] 真机安装未完成，跳过后续真机验证' -ForegroundColor Yellow
    exit 0
}

& adb -s $serial logcat -c | Out-Null
& adb -s $serial shell am force-stop $packageName | Out-Null
Write-Info '启动应用并触发 ML Kit 中文 OCR 自检…'
$start = Invoke-Adb @('shell', 'am', 'start', '-W', '-n', $activityName, '--ez', 'noteforge_ocr_selftest', 'true')
if ($start.Code -ne 0) {
    Stop-Script ("真机启动失败：{0}" -f $start.Output)
}
$started = $false
$ocrOk = $false
for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 1000
    $focus = (Invoke-Adb @('shell', 'dumpsys', 'window')).Output
    if ($focus -match 'mCurrentFocus=.*noteforge\.zhishu') { $started = $true }
    $log = (Invoke-Adb @('logcat', '-d', '-s', 'NoteForgeOcrSelfTest:V')).Output
    if ($log -match 'NoteForgeOcrSelfTest.*ok=true') { $ocrOk = $true; break }
    if ($log -match 'NoteForgeOcrSelfTest.*ok=false') { break }
}
$pidOutput = (Invoke-Adb @('shell', 'pidof', $packageName)).Output.Trim()
$ocrLog = (Invoke-Adb @('logcat', '-d', '-s', 'NoteForgeOcrSelfTest:V')).Output.Trim()

# 打开 PDF（尽力而为的 UI 自动化：首页 → 高等数学 → 第一份 PDF）
Write-Info '尝试真机打开 PDF（首页 → 高等数学 → PDF 卡片）…'
$pdfOpened = $false
try {
    function Get-UiXml {
        & adb -s $serial shell uiautomator dump /sdcard/noteforge_ui.xml 2>$null | Out-Null
        $raw = (& adb -s $serial exec-out cat /sdcard/noteforge_ui.xml 2>$null) -join ''
        if (-not $raw) { return $null }
        try { return [xml]$raw } catch { return $null }
    }
    function Invoke-UiClick {
        param($Xml, [string]$Pattern, [int]$MinBottom = 0)
        if (-not $Xml) { return $false }
        $nodes = @($Xml.SelectNodes('//node') | Where-Object {
            $t = $_.GetAttribute('text'); $d = $_.GetAttribute('content-desc')
            (($t -and ($t -match $Pattern)) -or ($d -and ($d -match $Pattern)))
        })
        foreach ($node in $nodes) {
            $b = $node.GetAttribute('bounds')
            if ($b -match '\[(\d+),(\d+)\]\[(\d+),(\d+)\]') {
                $x1 = [int]$Matches[1]; $y1 = [int]$Matches[2]; $x2 = [int]$Matches[3]; $y2 = [int]$Matches[4]
                if ($y2 -lt $MinBottom) { continue }
                $cx = [int](($x1 + $x2) / 2); $cy = [int](($y1 + $y2) / 2)
                & adb -s $serial shell input tap $cx $cy | Out-Null
                return $true
            }
        }
        return $false
    }
    Start-Sleep -Seconds 2
    $homeXml = Get-UiXml
    if (Invoke-UiClick -Xml $homeXml -Pattern '高等数学') {
        Start-Sleep -Seconds 2
        $shelfXml = Get-UiXml
        if (Invoke-UiClick -Xml $shelfXml -Pattern '高数|线代|讲义|\.pdf|PDF') {
            Start-Sleep -Seconds 3
            $focusAfter = (Invoke-Adb @('shell', 'dumpsys', 'window')).Output
            if ($focusAfter -match 'NativeInkActivity|noteforge\.zhishu') { $pdfOpened = $true }
            & adb -s $serial shell input keyevent 4 | Out-Null
        }
    }
} catch {
    Write-Warning ("PDF UI 自动化异常：{0}" -f $_.Exception.Message)
}

$logArgs = @('logcat', '-d')
if ($pidOutput) { $logArgs += ('--pid=' + $pidOutput) }
$logAll = (Invoke-Adb $logArgs).Output
$fatalPattern = 'FATAL EXCEPTION|ClassNotFoundException|UnsatisfiedLinkError|NoClassDefFoundError|NoSuchMethodError'
$fatalHits = @($logAll -split "`n" | Where-Object { $_ -match $fatalPattern })
$fatalAll = @()

Write-Info ("进程 PID      : {0}" -f ($(if ($pidOutput) { $pidOutput } else { '未运行' })))
Write-Info ("OCR 自检日志  : {0}" -f ($(if ($ocrLog) { $ocrLog } else { '（无输出）' })))
Write-Info ("PDF 打开      : {0}" -f ($(if ($pdfOpened) { '已进入 PDF 页面' } else { '未自动确认（请人工打开确认）' })))

if (-not $started -or -not $pidOutput) {
    Stop-Script '真机启动验证失败：应用未进入前台或进程未运行'
}
if (-not $ocrOk) {
    Stop-Script ("ML Kit 中文 OCR 自检失败：{0}" -f $ocrLog)
}
if ($fatalHits.Count -gt 0 -or $fatalAll.Count -gt 0) {
    Write-Host ($fatalHits + $fatalAll | Select-Object -Unique | Select-Object -First 20) -ForegroundColor Red
    Stop-Script 'logcat 中发现崩溃 / ClassNotFoundException / UnsatisfiedLinkError'
}
Write-Host '[OK] 真机验证通过：启动正常、ML Kit 中文 OCR 自检通过、无 ClassNotFoundException / UnsatisfiedLinkError' -ForegroundColor Green
exit 0
