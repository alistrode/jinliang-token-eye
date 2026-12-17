# 津梁token经济眼

> 渡口之上，观词元之潮。  
> 一个监测中国 AI API 中转与词元经济的宏观数据观测台：以统计学与金融学为骨，视觉与交互对齐津梁中转站本站的世界树主题。

本项目从一份 ODT 笔记出发，把“纳指 / AI 纳指作为上游、巨头财报与集中度、国内中转站数量、利润率、从业人口、Token 调用量、中转站经济吞吐”的零散问题，做成了一个**可运行、可刷新、可复核**的 Web 观测台。

## 立即运行

环境：Node.js 20+（无第三方运行时依赖）；自包含分发包已内置 Node.js 运行时，解压后直接双击 `start.cmd`。

在源码根目录（仓库的 `src/` 或分发包解压后的根目录）执行：

```powershell
npm start
```

打开：<http://127.0.0.1:4173>

当前快照已经生成并随项目提供。需要重新采集公开数据时：

```powershell
npm run refresh      # 约 40–90 秒，写入 data/snapshot.json
npm run refresh:lab  # 刷新 Gemini 中转站监测与倍率台静态快照
npm run audit:gemini # 逐站审计 76 家 Gemini 4 上游，约 15–30 秒
npm test             # 12 项主刊 + 14 项倍率台 + 14 项同行情报台检查
```

页面右上角的「取新数据」会调用 `POST /api/refresh` 在后台采集，并轮询 `/api/health`；采集期间旧快照保持可读。服务默认每 6 小时自动刷新，可用环境变量关闭或调整：

```powershell
$env:REFRESH_INTERVAL_HOURS = "0"   # 关闭定时刷新
$env:PORT = "4180"                  # 更换端口
npm start
```

刷新采用**核心完整性门槛 + 原子写入**：如果本轮缺少上游指数、八家公司账本、词元记录或中转目录，构建会失败并保留上一份完整快照，不会用残缺数据覆盖文件，也不会替换服务内存中的数据。成功构建后，上一份完整快照会保存为 `data/snapshot.last-good.json`。

若右上角显示「缓存恢复」，表示上一轮刷新时某几个核心上游源临时不可达，页面使用了最近一次成功快照与本地 SEC 缓存；来源簿与交叉验证簿会标出这些条目的「缓存恢复」状态，下一次成功刷新会自动替换。

## 本地启动脚本

`scripts/launch-jinliang.ps1`、`scripts/launch-relay-lab.ps1` 与 `scripts/launch-intel-radar.ps1` 会检查本机服务：若尚未运行，则以隐藏窗口启动 `server.mjs`，等待健康检查通过后打开主刊、倍率台或情报台。脚本使用 PATH 中的 Node.js，适合本机已有 Node.js 环境；自包含分发包请使用根目录的 `start.cmd`。三枚快捷方式原文件保存在仓库的 `src/shortcuts/`，并随分发包提供在 `shortcuts/`；它们内含本机绝对路径，仅用于恢复原桌面入口。

三枚图标世界树版源文件在 [`public/icons/worldtree/`](public/icons/worldtree/)，分别是 `token-eye.svg`、`relay-lab.svg` 与 `intel-radar.svg`，并配有多尺寸 `.ico` 和 256px PNG；网页标签页图标使用新文件。上一版墨底图标归档在 [`public/icons/legacy/`](public/icons/legacy/)，新版预览见 [`screenshots/icon-family.png`](screenshots/icon-family.png)。

## 视觉（对齐中转站本站）

网站视觉以 `krysuyvovnonnece.cn` 的 `worldtree-theme` 为基准：墨 `#232a2e`、雾 `#f0f5f7`、珍珠 `#fcfefe`、金线 `#e0cc96`；正文使用无衬线字体（微软雅黑 / PingFang / Noto Sans），标题使用衬线字体（Noto Serif / 宋体）500 字重，主按钮为墨底珠白字、圆角 3px，重点面板采用「顶部金线 + 珍珠磨砂面」。

共享覆盖层为 [`public/site-theme.css`](public/site-theme.css)，雪世界树背景和站点 logo 取自 [`public/brand/`](public/brand/)，由主刊、倍率台与情报台共用；暗色模式映射本站的 `.dark` 变量。视觉预览见 [`theme-worldtree-alignment.png`](screenshots/theme-worldtree-alignment.png) 与 [`theme-main-desktop.png`](screenshots/theme-main-desktop.png)。

## 倍率台（12 月 18 日新增）

打开：<http://127.0.0.1:4173/relay-lab.html>（主刊导航栏「倍率台」直达）。

它把便签里的三项任务做成了一个可计算的工作台：

- **寻找谷歌中转站**：接入 Jvlang「Gemini API 稳定低价专区」当轮 198 家稳定站、12,942 条 Gemini 公开报价，站点详情按模型拆出「站内标价 ÷ 官方价」的有效倍率；
- **倍率监测**：打开页面就自动算好当前列表的「有效倍率」并写入表格，顶部同时给出榜单前 30 家的自动中位倍率，不需要逐个站点点开；支持搜索、模型筛选、关注列表、排序、看明细与手动刷新；模型筛选额外合并了 76 家 Gemini 4 站点的逐站审计结果，补足榜单只显示前 3 个模型的盲区；
- **倍率计算**：两种口径——按站点公开报价换算，或按模型倍率 × 分组倍率估算；默认示例自动计算，改动任意输入立即重算，不需要点计算按钮；填入本站售价即可直接看月成本、月收入与毛利率；
- **10 元 / 亿 Token 基准**：把便签里的 GPT 成本锚点换算成 `¥0.10 / 百万 Token`，并放回 GPT-6.3 Astra、GPT-6.2 Sol、Gemini 4 Neon 等官方参考价旁边。它是待核验假设，不是供应商报价。

自动倍率的实际界面见 [`screenshots/rate-auto-monitor.png`](screenshots/rate-auto-monitor.png)。

相关命令：

```powershell
npm run start:lab    # 只启动倍率台，独立端口 4180（主服务 4173 已集成 /api/relay-lab）
npm run refresh:lab  # 重新拉取 Jvlang 稳定榜与 OpenRouter 官方参考价
npm run audit:gemini # 逐站审计 Gemini 4 上游，写入 data/gemini-upstream-audit.json 与模型补全映射
```

如果 OpenRouter 或 Jvlang 临时不可达，倍率台会回退到上一份官方价底稿与 `public/data/` 下的静态快照；页面右上角会提示「静态快照」。站内公开标价是「站内美元余额 / 百万 Token」，不等于人民币实付；**它不验证 API 真实性、资金安全、退款或数据安全**。

## 同行情报简报 + 自动巡检（12 月 18 日新增）

主入口：<http://127.0.0.1:4173/intel-radar.html>（**综合报告与图表**，主刊/倍率台导航「情报台」直达）  
明细库：<http://127.0.0.1:4173/intel-library.html>（完整台账、CRUD、监测队列、平台口径卡）

这一版把“手工情报台”改成了一套**自动巡检 + 自动录入 + 自动成图**的竞品简报：

- **综合报告**：平台分布、采集方式、钩子主题、高互动样本四张图，加上程序生成的执行摘要、摘要指标；默认首页不再是明细表。
- **自动巡检**：外部定时巡检任务按 `web_search` 巡检小红书/抖音/视频号/招聘/行业信号，写入候选并调用 `/api/intel/harvest`（或离线脚本）自动入库；自动生成规范化 URL、平台、标签、摘要，并自动去重；
- **巡检日志**：`meta.monitor` 保存运行时间、查询数、候选、新增/已见/跳过、状态；报告页显示最近一次、平台覆盖、历史日志和“最新自动发现”；
- **明细保留**：`intel-library.html` 继续支持筛选、搜索、新增/编辑/删除、标记检查、负责人、备注、证据、CSV/JSON 导出和 12 条平台口径卡；
- **不登录平台**：巡检只用公开搜索索引，不登录小红书/抖音/视频号、不抓取评论区或私信；小红书匿名页面常 404、抖音常为 JS 外壳，所以平台内数据以公开索引可见部分为准；
- **站点视觉**：报告页与明细库共用 `public/site-theme.css` 的 worldtree 主题（墨 `#232a2e` / 雾 `#f0f5f7` / 金线 `#e0cc96` / 珍珠磨砂卡 / 雪世界树背景），与中转站本站保持一致。

数据文件：`data/competitor-intel.json`；`public/data/competitor-intel.json` 是只读降级备份，每次写入自动同步。巡检任务说明在 `docs/intel-monitor-agent.md`，离线入库脚本为 `scripts/intel-auto-ingest.mjs`。

初始数据来自 2026-12-17 的公开检索与页面采样，之后由自动巡检持续补充；不是广告后台数据。来源与判断保留在情报库条目、巡检记录与公开链接中。

2026-12-17 22:30 的测试巡检已实际跑通：10 个查询、12 条候选、新增 11 条；按标题/URL 再查重后，当前情报库为 43 条（30 条初始 + 13 条自动采集）。如需定时更新，可由外部调度器每天运行巡检并调用离线入库脚本，具体见 [`docs/intel-monitor-agent.md`](docs/intel-monitor-agent.md)。

## 这份观测台回答什么

| ODT 里的问题 | 页面位置 | 数据 / 方法 |
|---|---|---|
| 纳指、AI 纳指是上游，决定行业流动性 | 壹 · 上游之水 | Nasdaq 100（NDX）与 Nasdaq CTA AI（NQINTEL）日线、QQQ 成交量与 Amihud 非流动性、10 年期美债、自建“上游水位”合成分位 |
| 大公司财报：投资、市值、债务 | 贰 · 巨头账本 | 8 家公司最新 10-K：收入、资本开支、研发、经营现金流、自由现金流、总债务、净债务/EBITDA、市值；逐家公司市值 = 收盘价 × 摊薄股本 |
| 垄断程度 | 贰 · 巨头账本 | 市值 HHI、CR4；资本开支 CR4、收入 CR4；明确标注“样本内”，不是 AI 全行业 |
| 国内 AI 中转站大概有多少家 | 肆 · 中转图谱 | Jvlang 监测 785 家 / 稳定 357 家；Folkbench 155 家；LMSpeed 中转分类 87 家；AITrustTools 100 站实测。所有数字口径不同，不可相加 |
| 行业利润率 | 伍 · 利润与吞吐 | 个案：月流水约 500 万元、毛利率近 50%；样本：API 中位倍率 0.12×。二者并置得到“隐含上游成本上限 6%”；没有审计数据，所以不伪造“行业净利率” |
| Token 调用量 | 叁 · 词元潮汐 | 国家数据局、光明日报、信通院：2024 年初约 1000 亿/日 → 2025 年末 100 万亿/日 → 2026 年 6 月约 500 万亿/日；2025 全年 21,100 万亿 |
| 中转站行业经济吞吐规模 | 伍 · 情景推演 | 明确标注为情景实验的确定性模型：一个 500 万/月的头部样本 + 稳定站 × 经营比例 × 中位月 GMV × 长尾倍数；所有假设由用户滑块控制 |
| 从业人口 | 陆 · 人与岸 | 中国 2023 年经济普查信息业 1506.7 万人；美国 BLS 信息业与计算机系统设计就业；中转站直接就业 357–1,785 人的情景区间 |
| 统计学肯定有误差 | 方法论 / 各图注 | Wilson 95% 区间、2,000 次自助抽样、历史 VaR/ES、因子回归的 R²、口径分层、单一来源标记 |

## 多源交叉验证

页面第柒章逐条列出验证簿。关键结果：

- **行情**：NDX、QQQ、AIQ 与 8 家公司收盘价分别比对 Nasdaq 官方与 Yahoo Finance；最大逐日差异低于 0.04%。
- **AI 纳指**：NQINTEL 历史只从 Nasdaq 官方指数接口取得，Yahoo 仅提供当前 / 5 日快照，因此被诚实标记为**单一来源官方数据**，不伪造第二历史源。
- **词元**：2025 年度累计与日均点位做量纲恒等校验；500 万亿 / 日由信通院报告与光明日报等公开表述交叉印证。
- **中转站**：Jvlang 与 Folkbench 在各自历史快照上同向扩张；多口径站数只作为“可见度阶梯”，不求和、不取均值。
- **利润**：个案的 50% 毛利率与样本的 0.12× 中位倍率被放在同一张推算纸上，产生**证据张力**（负毛利压力测试），而不是被平均掉。
- **劳动**：中国普查与美国 BLS 的行业定义、统计范围和时点不同，标记为**口径差异**，不硬比高低。

数据源的抓取时间、发布者、原始链接、方法说明，全部列在页面底部的「来源簿」和 `data/snapshot.json` 的 `sources` 中。

## 统计学与金融学

完整公式、窗口和局限见 [METHODOLOGY.md](./METHODOLOGY.md)；核心构件：

- 市场：年化波动、最大回撤、历史 VaR95 / ES95、Sharpe / Sortino / Calmar、Amihud 非流动性、20/60 日成交量比；
- 因子：`rᵢ = α + β_市场 r_NDX + β_利率 Δy₁₀ + ε` 的 OLS 估计（AI 纳指与八家公司等权篮子），报告 β、10bp 利率冲击、年化 α、R²，并注明不做因果识别；
- 公司：HHI、CR4、净债务/EBITDA、资本开支/经营现金流、自由现金流、EV/EBITDA 与 P/S；
- 统计不确定性：Wilson 区间、Bootstrap 中位 API 倍率、时间窗口敏感性、口径差异；
- 情景推演：不是抽样推断，不伪装成预测；读者可以显式改变假设。

## 目录

```text
jinliang-token-eye/
├─ server.mjs                   零依赖 Node 服务 / API / 静态文件
├─ rate-lab-server.mjs          倍率台独立服务（端口 4180，可选）
├─ src/
│  ├─ config.mjs                品牌、样本公司、文档型观测数据
│  ├─ reference.mjs             来源登记簿
│  ├─ sources.mjs               行情、SEC、Treasury、BLS、目录抓取
│  ├─ companies.mjs             XBRL 提取、市值、杠杆、集中度
│  ├─ analytics.mjs             统计与金融计算内核
│  ├─ build-snapshot.mjs        组合、交叉验证、生成 data/snapshot.json
│  ├─ relay-lab.mjs             倍率台采集、Gemini 站点明细解析与官方价映射
│  └─ competitor-intel.mjs      情报库读写、校验、公开链接探测
├─ scripts/
│  ├─ refresh.mjs               主刊 CLI 刷新
│  ├─ refresh-relay-lab.mjs     倍率台刷新 + 前 30 家详情预烘焙
│  ├─ gemini-upstream-audit.mjs Gemini 4 上游逐站审计
│  ├─ intel-auto-ingest.mjs    离线/定时巡检候选 JSON 入库
│  ├─ test.mjs                  主刊数据 / 前端完整性测试
│  ├─ test-relay-lab.mjs        倍率台数据 / 公式 / 页面测试
│  └─ test-intel-radar.mjs      情报库 / 自动巡检 / 报告页测试
├─ public/
│  ├─ index.html
│  ├─ styles.css
│  ├─ app.js
│  ├─ relay-lab.html            倍率台页面
│  ├─ relay-lab.css
│  ├─ relay-lab.js
│  ├─ relay-math.mjs            可单测的报价 / 倍率数学内核
│  ├─ intel-radar.html          同行情报简报（报告 + 图表 + 自动巡检）
│  ├─ intel-report.css
│  ├─ intel-report.js
│  ├─ intel-library.html        情报明细库（CRUD / 台账 / 口径卡）
│  ├─ intel-radar.css
│  ├─ intel-radar.js
│  ├─ site-theme.css            中转站 worldtree 主题对齐层（共用）
│  ├─ data/                     Gemini 站点、同行情报静态降级快照
│  ├─ brand/
│  │  ├─ logo.svg               中转站本站的津梁树标
│  │  ├─ worldtree.avif         雪世界树背景（AVIF）
│  │  └─ worldtree.webp         雪世界树背景（WebP）
│  ├─ icons/
│  │  ├─ worldtree/
│  │  │  ├─ token-eye.svg       世界树版通宝观潮眼（经济眼）
│  │  │  ├─ token-eye.ico / token-eye-256.png
│  │  │  ├─ relay-lab.svg       世界树版倍率算盘（倍率台）
│  │  │  └─ relay-lab.ico / relay-lab-256.png
│  │  └─ legacy/                上一版墨底金色图标（归档）
│  └─ favicon.svg               旧版通用回退图标
├─ data/snapshot.json           已生成的最新快照
├─ data/relay-lab.json          倍率台最新数据
├─ data/gemini-upstream-audit.json Gemini 4 上游逐站审计结果
├─ data/competitor-intel.json    同行情报库（起始样本 + 自动采集 + 巡检历史）
├─ data/harvests/               定时巡检的候选 JSON
├─ docs/intel-monitor-agent.md    Harness 定时巡检任务说明
├─ data/snapshot.last-good.json 上一份完整快照（自动备份）
└─ METHODOLOGY.md
```

## API

- `GET /api/overview`：完整快照（市场、公司、词元、中转、利润、劳动、验证、来源）。
- `POST /api/refresh`：在后台启动刷新，返回 `202`；客户端轮询 `/api/health`。
- `POST /api/refresh?wait=1`：同步等待刷新完成（用于自动化）。
- `GET /api/health`：快照时间、是否在刷新、最后错误。
- `GET /api/sources`：来源簿。
- `GET /api/relay-lab`：倍率台完整数据（官方参考价、198 家站点、摘要）。
- `GET /api/relay-lab/station?slug=<slug>`：某站按模型拆分的 Gemini 公开报价与有效倍率。
- `POST /api/relay-lab/refresh`：刷新倍率台；`?wait=1` 同步等待。
- `GET /api/intel`：情报库完整数据（元数据、起始与自动采集情报、平台口径卡、`meta.monitor` 巡检历史）。
- `POST /api/intel/items`：新增情报；服务端校验平台/类型/状态/优先级/日期并自动写入下次检查时间。
- `PATCH /api/intel/items/:id`：局部更新；用于编辑、标记检查、负责人、状态与备注。
- `DELETE /api/intel/items/:id`：删除情报。
- `POST /api/intel/probe`：探测一个公开链接的标题/描述；拒绝本机/内网地址；平台需登录时只返回提示，不绕过限制。
- `POST /api/intel/harvest`：批量写入巡检候选；自动识别平台/类型/标签、按规范 URL 去重，并记录 `meta.monitor` 运行日志。离线入口：`node scripts/intel-auto-ingest.mjs <候选.json>`。

## 边界与免责声明

- 785 是 Jvlang 的可达性监测名单，**不是行业总体**；中国 AI 中转站不存在一份可核对的工商全量名录。
- “稳定在线”只表示网站本轮可达，不代表 API 调用成功、计费一致或资金安全。
- 中转站倍率来自公开报价，站点不是随机抽样，且排序包含合作与运营加权。
- 倍率台的“有效倍率”优先是站内美元口径，未计充值比例；计算器才把充值汇率纳入。低价分组可能有限速、别名、条件价或模型降级，充值前请小额实测。
- 利润率的个案来自匿名投资人观察；本项目没有审计数据，因此不提供“行业净利率”。
- 公司数据来自 SEC 10-K，财年截止日不同；资本开支与研发费用未拆分 AI 部分；净债务只扣除 XBRL 中可识别为当期的现金与短投。
- 词元的“量”不等于“收入”；标价、实际支付价、国内与国外口径不可直接混用。
- 本页为研究性观测工具，不构成投资、法律或安全建议。

## 主要来源

- [国家数据局 / 人民日报：2025 年我国词元调用量约 21100 万亿](https://www.nda.gov.cn/sjj/swdt/mtsy/0430/20260430105026067104305_pc.html)
- [中国信通院：大模型词元服务性能监测报告（2026 年）](https://aihub.caict.ac.cn/docs/G9Ti6B1CNd3C)
- [光明日报：夯实词元经济的制度基础](https://epaper.gmw.cn/gmrb/html/content/202612/08/content_32367.html)
- [澎湃：中国日均 500 万亿 token](https://m.thepaper.cn/newsDetail_forward_34346599)
- [中国企业家杂志：月入 500 万、毛利 50%](https://finance.sina.com.cn/wm/2026-05-07/doc-inhwzmmn7855181.shtml)
- [Nasdaq CTA Artificial Intelligence Index (NQINTEL)](https://indexes.nasdaq.com/Index/Overview/NQINTEL)
- [SEC EDGAR Company Facts](https://data.sec.gov/)
- [Folkbench 中转站列表](https://folkbench.com/stations)
- [Jvlang alive.json](https://jvlangai.com/assets/v2/data/alive.json)
- [Jvlang · Gemini API 稳定低价中转站专区](https://jvlangai.com/best/gemini-api)
- [OpenRouter · Models API（官方参考价）](https://openrouter.ai/api/v1/models)
- [LMSpeed 中转站分类](https://lmspeed.net/zh/provider/category/relay)
- [AITrustTools 大模型中转站研究与测评报告（2026）](https://github.com/AITrustTools/llm-relay-assessment)
- [国家统计局：第五次全国经济普查公报（第四号）](https://www.stats.gov.cn/sj/zxfb/202412/t20241226_1957894.html)
- [国家统计局：2025 年城镇单位就业人员年平均工资](https://www.stats.gov.cn/sj/zxfb/202605/t20260515_1963707.html)
- [U.S. BLS Current Employment Statistics](https://www.bls.gov/ces/)
- [U.S. Treasury Daily Par Yield Curve](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve)
