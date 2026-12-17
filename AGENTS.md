# 津梁token经济眼 · 仓库范围与上传规则

本仓库只承载津梁token经济眼的源码、文档、经用户确认的三枚桌面快捷方式原文件与 Windows 自包含分发包。

## 边界

- 不提交个人 profile、本地定时任务配置、运行日志、`node_modules`、本机代理/证书、密钥、账号联系方式或真实运行状态。除 `src/shortcuts/` 下经用户确认的三枚 `.lnk` 原文件外，不提交其他桌面快捷方式或个人绝对路径；`.gitignore` 只放行 `src/shortcuts/*.lnk`。
- 仓库与分发包包含脱敏源码、前端、公开种子与公开调研快照、测试、文档、运行时，以及经用户确认的桌面快捷方式原文件；`src/` 是源码唯一来源，`release/` 中包内源码必须与 `PACKAGE.json` 记录的来源提交一致。
- `src/shortcuts/` 中的 `.lnk` 指向本机工作目录中的启动脚本与图标，内含本机绝对路径，仅用于恢复个人桌面入口；它们随分发包提供（包内为 `shortcuts/`）。
- 工具只使用公开数据与公开链接；不登录平台、不抓取私信或评论，不把公开报价当作成交价或行业总体。

## 分发规则

- `release/JinliangTokenEye-<version>-win10-x64.zip` 为自包含分发包（内置 Node.js 运行时），使用 Git LFS。
- 每个包同时提交 `.sha256`、`SHA256SUMS` 与 `PACKAGE.json`（版本、运行时、来源提交、源码文件哈希、是否含凭据）。
- 单文件超过 100 MB 必须走 LFS 或 Release 附件，禁止直接作为普通 Git 对象提交。

## 构建与验证

- 源码：在 `src/` 执行 `npm start`（Node.js ≥ 20）；测试使用 `npm test`。
- 打包：在源码提交完成后，于 `src/` 执行 `scripts/build-release.ps1 -NodeExe <path-to-node.exe>`；脚本从当前提交的 `src/` 与指定的 Node.js 24 运行时生成 zip、`PACKAGE.json`、SHA256 清单与 `release/README.md`。
- 分发包包含 `shortcuts/` 下的三枚桌面快捷方式原文件（含本机绝对路径）；不包含 `node_modules`、本地定时任务配置、日志或私有状态。

## 发布

- 默认分支 `main`；每次发布使用 tag 保留版本；发布后同步 `alistrode/project-index` 与组织项目导航，保持分发形态 / 上传进度描述与实际一致。
