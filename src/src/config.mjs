export const APP = {
  name: "津梁",
  fullName: "津梁token经济眼",
  english: "JINLIANG · THE TOKEN ECONOMY EYE",
  subtitle: "中国 AI API 中转产业的宏观观测",
  tagline: "津梁之上，观词元之潮。",
  taglineSource: "本刊题记",
  epigraph: "观水有术，必观其澜。",
  epigraphSource: "《孟子·尽心上》",
  issue: "丙午年冬 · 试刊号",
  disclaimer:
    "本刊是一份研究性观测工具，不构成投资建议。所有推算与情景区间均已标注，不应当被当作行业统计事实。",
};

export const COMPANIES = [
  {
    ticker: "NVDA",
    cik: "0001045810",
    name: "NVIDIA",
    zh: "英伟达",
    role: "AI 加速芯片",
    color: "#7f9d6a",
  },
  {
    ticker: "MSFT",
    cik: "0000789019",
    name: "Microsoft",
    zh: "微软",
    role: "云 / 平台",
    color: "#6e8ba8",
  },
  {
    ticker: "GOOGL",
    cik: "0001652044",
    name: "Alphabet",
    zh: "谷歌",
    role: "模型 / 云 / 平台",
    color: "#b2955f",
  },
  {
    ticker: "AMZN",
    cik: "0001018724",
    name: "Amazon",
    zh: "亚马逊",
    role: "云 / 基础设施",
    color: "#c3855f",
  },
  {
    ticker: "META",
    cik: "0001326801",
    name: "Meta",
    zh: "Meta",
    role: "模型 / 应用",
    color: "#8f7ca8",
  },
  {
    ticker: "AVGO",
    cik: "0001730168",
    name: "Broadcom",
    zh: "博通",
    role: "网络 / 定制芯片",
    color: "#b36b74",
  },
  {
    ticker: "ORCL",
    cik: "0001341439",
    name: "Oracle",
    zh: "甲骨文",
    role: "云 / 数据库",
    color: "#a7614a",
  },
  {
    ticker: "AMD",
    cik: "0000002488",
    name: "AMD",
    zh: "超威半导体",
    role: "AI 加速芯片 / CPU",
    color: "#5f8c82",
  },
];

/**
 * 这些是“文档型”数据：来自公开发布物的离散观测，而不是可逐秒拉取的行情。
 * 每一条都保留出处，刷新时不会由模型重新编造。
 */
export const TOKEN_CALLS = [
  {
    date: "2024-01",
    chartDate: "2024-01-01",
    label: "2024 年初",
    daily: 1e11,
    exact: false,
    note: "约 1000 亿 / 日",
    source: "src-nda-tokens-2025",
  },
  {
    date: "2025-01",
    chartDate: "2025-01-01",
    label: "2025 年初",
    daily: 1e12,
    exact: false,
    note: "超 1 万亿 / 日",
    source: "src-nda-tokens-2025",
  },
  {
    date: "2025-12",
    chartDate: "2025-12-31",
    label: "2025 年末",
    daily: 1e14,
    exact: false,
    note: "约 100 万亿 / 日",
    source: "src-nda-tokens-2025",
  },
  {
    date: "2026-03",
    chartDate: "2026-03-31",
    label: "2026 年 3 月",
    daily: 1.4e14,
    exact: false,
    note: "超 140 万亿 / 日",
    source: "src-gmw-tokens",
  },
  {
    date: "2026-06",
    chartDate: "2026-06-30",
    label: "2026 年 6 月",
    daily: 5e14,
    exact: false,
    note: "约 500 万亿 / 日",
    source: "src-caict-2026",
  },
];

export const TOKEN_ANNUAL_2025 = {
  tokens: 2.11e16,
  label: "21,100 万亿",
  source: "src-nda-tokens-2025",
};

export const TOKEN_PRICES = {
  domestic2025H2Cny: 6.8,
  domestic2026Cny: 13.46,
  foreign2026Cny: 117.8,
  globalActualMayUsd: 2.04,
  globalActualSepUsd: 0.97,
  note: "信通院口径为“归一化均价”，面向当期模型；Silicon Data 口径为按真实用量加权的实际支付价。两者不是同一把尺子。",
  sources: ["src-caict-2026", "src-paper-price"],
};

export const RELAY_HISTORY = [
  {
    date: "2026-12-05",
    folkbenchTotal: 127,
    folkbenchJoined: 63,
    note: "Folkbench 公开快照说明",
    source: "src-folkbench-history",
  },
  {
    date: "2026-12-12",
    jvlangMonitored: 776,
    jvlangStable: 356,
    note: "Jvlang 公开说明",
    source: "src-jvlang-history",
  },
];

export const PROFIT_EVIDENCE = {
  topProjectMonthlyGmvCny: 5_000_000,
  topProjectGrossMargin: 0.5,
  topProjectSource: "src-profit-report",
  priceWarLow: 0.2,
  priceWarHigh: 0.5,
  legitimateWholesaleLow: 0.5,
  legitimateWholesaleHigh: 0.7,
  note: "月流水 500 万元、毛利率近 50% 是投资人对单个项目的观察，不是行业普查；2—5 折出售与账号池拆分的描述来自同一篇调查报道。",
};

export const CHINA_LABOR = {
  censusYear: 2023,
  infoSectorEnterprisesWan: 1506.7,
  infoSectorGrowth2018Pct: 51.4,
  infoSectorLegalEntitiesWan: 169.1,
  legalEntityGrowth2018Pct: 85.2,
  nonPrivateAvgWage2025Cny: 248752,
  nonPrivateAvgWageGrowth2025Pct: 4.1,
  privateAvgWage2025Cny: 128166,
  privateAvgWageGrowth2025Pct: 4.0,
  source: "src-nbs-census",
  wageSource: "src-nbs-wage",
};

export const RELAY_EMPLOYMENT_SCENARIO = {
  lowFtePerStableStation: 1,
  highFtePerStableStation: 5,
  note: "按每个稳定在线中转站 1—5 名直接从业者的情景区间；不是普查，也不包含外包、支付、上游号池与自由职业者。",
};

export const AITRUST_SNAPSHOT = {
  date: "2026-09",
  sitesTested: 100,
  modelSiteCombos: 849,
  unavailableCombos: 135,
  sitesWithUnavailable: 45,
  authenticityAnomalyCombos: 296,
  sitesWithAuthenticityAnomaly: 75,
  hiddenInjectionCombos: 110,
  latencyAnomalyCombos: 239,
  source: "src-aitrust",
};

export const DIRECTORY_HISTORY_NOTE = {
  folkbenchPrior: 127,
  folkbenchPriorDate: "2026-12-05",
  jvlangPrior: 776,
  jvlangPriorDate: "2026-12-12",
};
