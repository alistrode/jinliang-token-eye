[CmdletBinding()]
param(
  [string]$NodeExe = '',
  [string]$Version = ''
)

$ErrorActionPreference = 'Stop'
$Source = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$RepoRoot = (Resolve-Path (Join-Path $Source '..')).Path
$ReleaseDir = Join-Path $RepoRoot 'release'
$PackageName = 'JinliangTokenEye'

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw '找不到 git；发布包必须从已提交的源码归档生成。'
}

$package = Get-Content (Join-Path $Source 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $Version) { $Version = $package.version }
if (-not $Version) { throw '无法从 src/package.json 读取版本号。' }

$sourceStatus = @(& git -C $RepoRoot status --porcelain -- src 2>$null)
if ($LASTEXITCODE -ne 0) { throw 'git status 失败；无法确认源码提交状态。' }
if ($sourceStatus.Count -gt 0) {
  throw ("src 有未提交改动，请先提交源码再打包：`n" + ($sourceStatus -join [Environment]::NewLine))
}

$commitOutput = @(& git -C $RepoRoot rev-parse HEAD 2>$null)
if ($LASTEXITCODE -ne 0 -or $commitOutput.Count -eq 0) { throw '无法读取当前 Git HEAD。' }
$sourceCommit = $commitOutput[0].Trim()

if (-not $NodeExe) {
  $candidates = @(
    $env:TE_BUILD_NODE_EXE,
    (Join-Path $RepoRoot 'release\JinliangTokenEye-Windows-x64\runtime\node.exe'),
    (Join-Path $RepoRoot 'release\runtime\node.exe'),
    (Join-Path $HOME '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe')
  ) | Where-Object { $_ }
  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate) {
      $NodeExe = $candidate
      break
    }
  }
  if (-not $NodeExe) {
    $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCommand) { $NodeExe = $nodeCommand.Source }
  }
}
if (-not $NodeExe -or -not (Test-Path -LiteralPath $NodeExe)) {
  throw '找不到 Node.js 24 运行时；请使用 -NodeExe 指定 node.exe 完整路径。'
}

$runtimeVersionOutput = @(& $NodeExe --version 2>$null)
if ($LASTEXITCODE -ne 0 -or $runtimeVersionOutput.Count -eq 0) {
  throw "无法读取 Node 运行时版本：$NodeExe"
}
$runtimeVersion = $runtimeVersionOutput[0].Trim()
if ($runtimeVersion -notmatch '^v24\.') {
  throw "自包含包需要 Node.js 24 运行时，当前为 $runtimeVersion；请使用 -NodeExe 指定正确版本。"
}

$zipName = "$PackageName-$Version-win10-x64.zip"
$stageName = "$PackageName-$Version-win10-x64"
$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ("jinliang-token-eye-build-" + [guid]::NewGuid().ToString('N'))
$stageDir = Join-Path $tempRoot $stageName
$sourceZip = Join-Path $tempRoot 'source.zip'
$outZip = Join-Path $tempRoot $zipName

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, [Text.UTF8Encoding]::new($false))
}

try {
  New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

  & git -C $RepoRoot archive --format=zip --output=$sourceZip "${sourceCommit}:src"
  if ($LASTEXITCODE -ne 0) { throw 'git archive 源码失败。' }
  Expand-Archive -LiteralPath $sourceZip -DestinationPath $stageDir -Force

  # Git archive 输出规范化后的换行；按 .gitattributes 在包内恢复 Windows 文本文件的 CRLF。
  $crlfExtensions = @('.cmd', '.bat', '.ps1', '.vbs')
  $lfExtensions = @('.sh')
  foreach ($textFile in @(Get-ChildItem -LiteralPath $stageDir -Recurse -File -Force)) {
    $extension = $textFile.Extension.ToLowerInvariant()
    if (($crlfExtensions -notcontains $extension) -and ($lfExtensions -notcontains $extension)) { continue }
    $bytes = [IO.File]::ReadAllBytes($textFile.FullName)
    $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
    $text = [Text.Encoding]::UTF8.GetString($bytes)
    if ($hasBom) { $text = $text.TrimStart([char]0xFEFF) }
    if ($lfExtensions -contains $extension) {
      $text = $text -replace "`r?`n", "`n"
    }
    else {
      $text = $text -replace "`r?`n", "`r`n"
    }
    [IO.File]::WriteAllText($textFile.FullName, $text, [Text.UTF8Encoding]::new($hasBom))
  }

  New-Item -ItemType Directory -Force -Path (Join-Path $stageDir 'runtime') | Out-Null
  Copy-Item -LiteralPath $NodeExe -Destination (Join-Path $stageDir 'runtime\node.exe') -Force
  if (-not (Test-Path -LiteralPath (Join-Path $stageDir 'start.cmd'))) {
    throw '源码中没有 start.cmd；请先补充发布包入口。'
  }

  $stagePrefix = $stageDir.TrimEnd('\') + '\'
  $records = foreach ($file in @(Get-ChildItem -LiteralPath $stageDir -Recurse -File -Force)) {
    $relative = $file.FullName.Substring($stagePrefix.Length).Replace('\', '/')
    if ($relative.StartsWith('runtime/')) { continue }
    $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    [pscustomobject]@{ relative_path = $relative; sha256 = $hash }
  }
  $records = @($records | Sort-Object relative_path)
  if ($records.Count -eq 0) { throw '没有找到可打包的源码文件。' }

  $manifestText = (($records | ForEach-Object { "$($_.relative_path):$($_.sha256)" }) -join "`n") + "`n"
  $sha256 = [Security.Cryptography.SHA256]::Create()
  $manifestBytes = $sha256.ComputeHash([Text.Encoding]::UTF8.GetBytes($manifestText))
  $sha256.Dispose()
  $manifestHash = -join ($manifestBytes | ForEach-Object { $_.ToString('x2') })

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  if (Test-Path -LiteralPath $outZip) { Remove-Item -LiteralPath $outZip -Force }
  [System.IO.Compression.ZipFile]::CreateFromDirectory(
    $stageDir,
    $outZip,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $true
  )

  $zipSize = (Get-Item -LiteralPath $outZip).Length
  $zipSha = (Get-FileHash -LiteralPath $outZip -Algorithm SHA256).Hash.ToLowerInvariant()

  New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null
  $releaseZipPath = Join-Path $ReleaseDir $zipName
  Copy-Item -LiteralPath $outZip -Destination $releaseZipPath -Force

  Write-Utf8NoBom (Join-Path $ReleaseDir "$zipName.sha256") ($zipSha + '  ' + $zipName + "`n")

  $packageInfo = [ordered]@{
    name = $PackageName
    display_name = '津梁token经济眼'
    version = $Version
    platform = 'win10'
    arch = 'x64'
    entrypoint = 'start.cmd'
    runtime = [ordered]@{
      language = 'Node.js'
      version = $runtimeVersion.TrimStart('v')
      mode = 'bundled'
      path = 'runtime/node.exe'
    }
    package = [ordered]@{
      file = $zipName
      size_bytes = $zipSize
      sha256 = $zipSha
    }
    source = [ordered]@{
      commit = $sourceCommit
      path = 'src/'
      file_count = $records.Count
      files_sha256 = $manifestHash
      files_sha256_algorithm = "SHA-256 over sorted lines '<relative_path>:<file_sha256>\n' for packaged non-runtime files"
    }
    contains_credentials = $false
    includes = @(
      'src（server、前端、公开数据与调研快照、测试、文档、start.cmd、shortcuts 桌面快捷方式原文件）',
      'runtime/node.exe（Node.js 24 运行时）'
    )
    excludes = @(
      'node_modules、本地定时任务配置',
      '运行日志、本机代理/证书、密钥与私密状态'
    )
    built_at_utc = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
    product = 'local web token economy observatory'
    third_party_dependencies = @()
  }
  $packageInfoPath = Join-Path $ReleaseDir 'PACKAGE.json'
  Write-Utf8NoBom $packageInfoPath (($packageInfo | ConvertTo-Json -Depth 8) + "`n")
  $packageInfoSha = (Get-FileHash -LiteralPath $packageInfoPath -Algorithm SHA256).Hash.ToLowerInvariant()
  Write-Utf8NoBom (Join-Path $ReleaseDir 'SHA256SUMS') (
    $zipSha + '  ' + $zipName + "`n" +
    $packageInfoSha + '  PACKAGE.json' + "`n"
  )

  $readmeTemplate = @'
# 分发包

| 文件 | 说明 |
| --- | --- |
| `__ZIP__` | Windows x64 自包含分发包：内置 Node.js __RUNTIME__ 运行时 + 完整源码 |
| `__ZIP__.sha256` | 包 SHA256（`sha256sum` 格式） |
| `SHA256SUMS` | 分发包与清单校验值 |
| `PACKAGE.json` | 版本、运行时、来源提交、源码文件哈希、是否含凭据 |

## 安装与运行

1. 解压 zip 到任意目录（建议路径不含空格）。
2. 双击 `start.cmd`，浏览器会打开 `http://127.0.0.1:4173`。
3. 关闭：在黑色窗口按 `Ctrl+C`，或直接关闭窗口。

分发包包含 `shortcuts/` 下的三枚桌面快捷方式原文件（内含本机绝对路径，仅用于恢复原桌面入口）。分发包不包含 `node_modules`、本地定时任务配置、日志或本机私密状态；首次运行后会在 `data/` 下写入公开快照与本地运行数据。主刊入口为 `http://127.0.0.1:4173/`，另有 `/relay-lab.html`、`/intel-radar.html` 与 `/intel-library.html`。

## 校验

```powershell
Get-FileHash .\__ZIP__ -Algorithm SHA256
Get-Content .\__ZIP__.sha256
```

包 SHA256：`__SHA__`

## 来源

源码提交：`__COMMIT__`（仓库 `src/`）。包内非运行时文件与该提交的 `src/` 逐字节一致（__COUNT__ 个文件），清单见 `PACKAGE.json`。
'@
  $releaseReadme = $readmeTemplate
  $releaseReadme = $releaseReadme.Replace('__ZIP__', $zipName)
  $releaseReadme = $releaseReadme.Replace('__RUNTIME__', $runtimeVersion.TrimStart('v'))
  $releaseReadme = $releaseReadme.Replace('__SHA__', $zipSha)
  $releaseReadme = $releaseReadme.Replace('__COMMIT__', $sourceCommit)
  $releaseReadme = $releaseReadme.Replace('__COUNT__', $records.Count.ToString())
  Write-Utf8NoBom (Join-Path $ReleaseDir 'README.md') $releaseReadme

  Write-Host "已生成发布包：$releaseZipPath"
  Write-Host "版本：$Version；来源提交：$sourceCommit；运行时：$runtimeVersion"
  Write-Host "包大小：$zipSize 字节；SHA256：$zipSha"
  Write-Host "源码文件：$($records.Count) 个；源码哈希：$manifestHash"
  Write-Host "已写入：PACKAGE.json、SHA256SUMS、$zipName.sha256、README.md"
}
finally {
  if (Test-Path -LiteralPath $tempRoot) {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
