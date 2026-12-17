# 分发包

| 文件 | 说明 |
| --- | --- |
| `JinliangTokenEye-1.0.0-win10-x64.zip` | Windows x64 自包含分发包：内置 Node.js 24.22.3 运行时 + 完整源码 |
| `JinliangTokenEye-1.0.0-win10-x64.zip.sha256` | 包 SHA256（`sha256sum` 格式） |
| `SHA256SUMS` | 分发包与清单校验值 |
| `PACKAGE.json` | 版本、运行时、来源提交、源码文件哈希、是否含凭据 |

## 安装与运行

1. 解压 zip 到任意目录（建议路径不含空格）。
2. 双击 `start.cmd`，浏览器会打开 `http://127.0.0.1:4173`。
3. 关闭：在黑色窗口按 `Ctrl+C`，或直接关闭窗口。

分发包不包含 `node_modules`、个人绝对路径、桌面快捷方式、本地定时任务配置、日志或本机私密状态；首次运行后会在 `data/` 下写入公开快照与本地运行数据。主刊入口为 `http://127.0.0.1:4173/`，另有 `/relay-lab.html`、`/intel-radar.html` 与 `/intel-library.html`。

## 校验

```powershell
Get-FileHash .\JinliangTokenEye-1.0.0-win10-x64.zip -Algorithm SHA256
Get-Content .\JinliangTokenEye-1.0.0-win10-x64.zip.sha256
```

包 SHA256：`e1f7d39f646578e46bcd502ca69a5f535da5b588293ec637ddfeee6cf7b9f34a`

## 来源

源码提交：`ee2aad89e8ab2f12362010f2641b5d6255ecf3af`（仓库 `src/`）。包内非运行时文件与该提交的 `src/` 逐字节一致（103 个文件），清单见 `PACKAGE.json`。