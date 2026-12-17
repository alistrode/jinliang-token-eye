# 津梁token经济眼 · Jinliang Token Eye

监测中国 AI API 中转与词元经济的宏观数据观测台：以上游纳指与 AI 纳指、八家巨头账本、词元潮汐、中转图谱、利润与吞吐为骨，并提供倍率台与同行情报简报。当前版本：**v1.0.1**。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| [src/](src/) | 完整源码、前端、公开数据与调研快照、测试、文档与启动脚本；使用说明见 [src/README.md](src/README.md) |
| [release/](release/) | Windows x64 自包含分发包、SHA256 与 `PACKAGE.json` |
| [src/shortcuts/](src/shortcuts/) | 三枚 Windows 桌面快捷方式原文件；随分发包提供，内含本机绝对路径，仅作本机桌面入口恢复 |
| [AGENTS.md](AGENTS.md) | 仓库范围、上传边界与发布规则 |

## 分发

- `release/JinliangTokenEye-1.0.1-win10-x64.zip`（同一文件也发布在 [Releases](https://github.com/alistrode/jinliang-token-eye/releases)）：解压后双击 `start.cmd`，内置 Node.js 24.22.3 运行时，默认打开 `http://127.0.0.1:4173`；服务只监听本机。包内 `shortcuts/` 附三枚桌面快捷方式原文件。
- 校验：`release/JinliangTokenEye-1.0.1-win10-x64.zip.sha256`、`release/SHA256SUMS`；包清单：`release/PACKAGE.json`。
- 源码运行：在 `src/` 下执行 `npm start`，要求 Node.js ≥ 20；`npm test` 运行主刊、倍率台与同行情报台共 40 项检查。
- 发布包使用 Git LFS 保存；未安装 Git LFS 时也可从 Releases 下载同一 zip。
- 主要入口：`http://127.0.0.1:4173/`、`/relay-lab.html`、`/intel-radar.html`、`/intel-library.html`。

分发包包含源码、前端、公开数据与调研快照、测试、文档、运行时，以及三枚桌面快捷方式原文件；不包含 `node_modules`、本地定时任务配置、日志或本机私有状态。

三枚快捷方式原文件位于 [src/shortcuts/](src/shortcuts/)，打包后位于分发包的 `shortcuts/`。它们指向本机工作目录中的启动脚本与图标，内含本机绝对路径，仅用于恢复个人桌面入口；换目录或换机后可能需重建。

## 上传边界

仓库与分发包均含经用户确认的三枚桌面快捷方式原文件（分发包内为 `shortcuts/`）；这些 `.lnk` 含本机绝对路径，仅用于恢复原桌面入口。公开报价不是成交价，Jvlang 等榜单不是行业总体；本工具不验证 API 真实性、模型未降级、资金或数据安全，也不构成投资、法律或安全建议。完整口径、公式与限制见 [src/README.md](src/README.md) 与 [src/METHODOLOGY.md](src/METHODOLOGY.md)。

## 来源

独立实现；数据来自 Nasdaq、SEC EDGAR、美国财政部、BLS、国家统计局、国家数据局、中国信通院、Jvlang、Folkbench、LMSpeed、AITrustTools、OpenRouter 与公开网页检索。界面视觉对齐津梁中转站本站的 worldtree 主题；第三方商标与数据归各自权利人。当前仓库未附开源许可证。

## 组织约定

本仓库遵循 `alistrode` 组织的上传规则：承载源码、文档、经用户确认的桌面快捷方式与自包含分发包；已有运行包随源码交付且源码匹配当前版本；不提交个人配置、日志、密钥或私密状态；大文件走 Git LFS 或 Release 附件；发布后同步项目索引与组织导航。详见 [AGENTS.md](AGENTS.md)。
