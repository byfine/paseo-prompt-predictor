import type { PluginText } from "@getpaseo/plugin";
import { defineTranslations, useTranslation } from "@getpaseo/plugin/client";
import type { BackendId, LanguageMode } from "../shared/contracts";
import type { PillPresentation } from "./suggestion-store";

const localeBundle = defineTranslations({
  resources: {
    en: { lang: "en" },
    zh: { lang: "zh" },
    "zh-CN": { lang: "zh" },
    "zh-Hans": { lang: "zh" },
  },
});

const pillMessages = defineTranslations({
  resources: {
    en: {
      title: "Prompt Predictor",
      idle: "Predict",
      ready: "Predict ({{count}})",
      selected: "{{count}} selected",
      generating: "Predicting…",
      paused: "Predict (Off)",
    },
    zh: {
      title: "提示词预测与优化",
      idle: "预测",
      ready: "预测 ({{count}})",
      selected: "已选 {{count}} 条",
      generating: "预测中…",
      paused: "预测 (暂停)",
    },
    "zh-CN": {
      title: "提示词预测与优化",
      idle: "预测",
      ready: "预测 ({{count}})",
      selected: "已选 {{count}} 条",
      generating: "预测中…",
      paused: "预测 (暂停)",
    },
    "zh-Hans": {
      title: "提示词预测与优化",
      idle: "预测",
      ready: "预测 ({{count}})",
      selected: "已选 {{count}} 条",
      generating: "预测中…",
      paused: "预测 (暂停)",
    },
  },
});

export function resolvePillText(
  language: LanguageMode,
  presentation: PillPresentation,
): { label: PluginText; title: PluginText } {
  if (language === "zh") {
    const label =
      presentation.kind === "generating"
        ? "预测中…"
        : presentation.kind === "selected"
          ? `已选 ${presentation.count} 条`
          : presentation.kind === "paused"
            ? "预测 (暂停)"
            : presentation.kind === "ready"
              ? `预测 (${presentation.count})`
              : "预测";
    return { label, title: "提示词预测与优化" };
  }
  if (language === "en") {
    const label =
      presentation.kind === "generating"
        ? "Predicting…"
        : presentation.kind === "selected"
          ? `${presentation.count} selected`
          : presentation.kind === "paused"
            ? "Predict (Off)"
            : presentation.kind === "ready"
              ? `Predict (${presentation.count})`
              : "Predict";
    return { label, title: "Prompt Predictor" };
  }
  const label: PluginText =
    presentation.kind === "generating"
      ? pillMessages.message("generating")
      : presentation.kind === "selected"
        ? pillMessages.message("selected", { count: presentation.count })
        : presentation.kind === "paused"
          ? pillMessages.message("paused")
          : presentation.kind === "ready"
            ? pillMessages.message("ready", { count: presentation.count })
            : pillMessages.message("idle");
  return { label, title: pillMessages.message("title") };
}

export interface PredictorCopy {
  pillLabel: string;
  pillTitle: string;
  popoverTitle: string;
  settingsTitle: string;
  cmdSettings: string;
  cmdPredict: string;
  cmdOptimize: string;
  cmdToggleSession: string;
  slashPredictDesc: string;
  slashEnhanceDesc: string;
  slashEnhanceHint: string;
  autoOn: string;
  autoOff: string;
  optimizeDraft: string;
  optimizePlaceholder: string;
  optimizing: string;
  undo: string;
  clear: string;
  suggestionsHeading: string;
  refresh: string;
  refreshing: string;
  emptyPaused: string;
  emptyDefault: string;
  tabHint: string;
  tabOrArrowHint: string;
  tabCycleHint: string;
  tabOrArrowCycleHint: string;
  chipHint: string;
  timelineChips: string;
  timelineCards: string;
  send: string;
  sending: string;
  fill: string;
  append: string;
  copy: string;
  copied: string;
  selectedSummary: string;
  includeDraft: string;
  clearSelection: string;
  mergeSend: string;
  mergeFill: string;
  mergeAi: string;
  mergingAi: string;
  mergedToast: string;
  appendedToast: string;
  selectForMerge: string;
  sessionDisabledToast: string;
  sessionEnabledToast: string;
  savedToast: string;
  testOkToast: string;
  testFailToast: string;
  fetchModelsOkToast: string;
  fetchModelsFailToast: string;
  optimizedToast: string;
  emptyDraftError: string;
  backendLabels: Record<BackendId, string>;
  // Settings labels
  secGeneral: string;
  secEngine: string;
  secEngineConfig: string;
  lblEnabled: string;
  lblTriggerMode: string;
  lblDisplayMode: string;
  lblTimelineStyle: string;
  lblMaxSuggestions: string;
  lblLanguage: string;
  lblSkipBackground: string;
  lblAutoPrefill: string;
  lblAcceptWithRightArrow: string;
  lblCliProviders: string;
  lblApiProviders: string;
  lblModel: string;
  lblThinking: string;
  lblReasoning: string;
  lblSubPresets: string;
  lblBaseUrl: string;
  lblProtocol: string;
  lblApiKey: string;
  lblApiKeyConfigured: string;
  lblApiKeyEmpty: string;
  lblClearKey: string;
  lblFetchModels: string;
  lblFetchingModels: string;
  lblUseLocalCcAuth: string;
  lblSave: string;
  lblSaving: string;
  lblTest: string;
  lblTesting: string;
  antigravityThinNotice: string;
  commandCodeNotice: string;
  mimoNotice: string;
}

const ZH_COPY: PredictorCopy = {
  pillLabel: "预测",
  pillTitle: "提示词预测与优化",
  popoverTitle: "下一步提示词预测",
  settingsTitle: "提示词预测",
  cmdSettings: "提示词预测：打开设置",
  cmdPredict: "提示词预测：立即预测下一句",
  cmdOptimize: "提示词预测：优化当前输入框草稿",
  cmdToggleSession: "提示词预测：切换当前会话自动预测",
  slashPredictDesc: "使用当前配置的模型预测下一条提示词",
  slashEnhanceDesc: "优化并润色你的提示词草稿",
  slashEnhanceHint: "<草稿内容>",
  autoOn: "自动",
  autoOff: "已暂停",
  optimizeDraft: "✨ 优化当前输入草稿",
  optimizePlaceholder: "先在输入框输入草稿再点此优化",
  optimizing: "优化中…",
  undo: "撤销",
  clear: "清空",
  suggestionsHeading: "推荐下一步",
  refresh: "↻ 换一批",
  refreshing: "预测中…",
  emptyPaused: "当前会话已暂停自动预测，可点右上角开关恢复或手动点「换一批」。",
  emptyDefault: "暂无预测。每轮回复结束后会自动生成，或点「换一批」立即预测。",
  tabHint: "桌面端空输入框按 Tab 可直接采纳第 1 条",
  tabOrArrowHint: "桌面端空输入框按 Tab 或 → 可直接采纳第 1 条",
  tabCycleHint: "桌面端空输入框按 Tab 采纳，Alt+[ / ] 切换候选",
  tabOrArrowCycleHint: "桌面端空输入框按 Tab 或 → 采纳，Alt+[ / ] 切换候选",
  chipHint: "点胶囊多选合并，点 ↵ 单条直发",
  timelineChips: "紧凑",
  timelineCards: "详情",
  send: "发送",
  sending: "发送中…",
  fill: "填入",
  append: "追加",
  copy: "复制",
  copied: "已复制",
  selectedSummary: "已选 {count} 条",
  includeDraft: "含当前草稿",
  clearSelection: "清空",
  mergeSend: "合并发送",
  mergeFill: "合并填入",
  mergeAi: "✨ AI 融合",
  mergingAi: "融合中…",
  mergedToast: "已用 {model} 融合提示词",
  appendedToast: "已追加到输入框草稿",
  selectForMerge: "勾选合并",
  sessionDisabledToast: "已暂停当前会话自动预测",
  sessionEnabledToast: "已恢复当前会话自动预测",
  savedToast: "提示词预测设置已保存",
  testOkToast: "测试成功 ({ms}ms): {sample}",
  testFailToast: "测试失败: {error}",
  fetchModelsOkToast: "已拉取 {count} 个可用模型",
  fetchModelsFailToast: "拉取模型失败: {error}",
  optimizedToast: "已用 {model} 优化提示词",
  emptyDraftError: "输入框为空，请先输入草稿内容。",
  backendLabels: {
    "antigravity-acp": "Gemini Antigravity (ACP Thin Client)",
    codex: "Codex CLI",
    claude: "Claude Code CLI",
    deepseek: "DeepSeek 官方 API",
    "xiaomi-mimo": "小米 MiMo Token / API",
    "command-code": "Command Code Go / Provider API",
    "custom-api": "自定义兼容 API",
  },
  secGeneral: "基础行为",
  secEngine: "选择预测模型来源（服务商 CLI 或直连 API）",
  secEngineConfig: "当前引擎参数配置",
  lblEnabled: "启用提示词预测",
  lblTriggerMode: "触发方式",
  lblDisplayMode: "展示方式",
  lblTimelineStyle: "消息流卡片样式",
  lblMaxSuggestions: "候选数量",
  lblLanguage: "输出语言",
  lblSkipBackground: "跳过后台与子 Agent",
  lblAutoPrefill: "自动预填首条到输入框（谨慎开启）",
  lblAcceptWithRightArrow: "空输入框支持按方向右键 (→) 采纳预测",
  lblCliProviders: "本机服务商 CLI（复用已有登录，无需额外 API Key）",
  lblApiProviders: "直连 HTTP API（速度快、无工具调用、按端点隔离密钥）",
  lblModel: "预测模型",
  lblThinking: "思考强度 (Thinking)",
  lblReasoning: "推理强度 (Reasoning Effort)",
  lblSubPresets: "快捷预设",
  lblBaseUrl: "API Base URL",
  lblProtocol: "接口协议",
  lblApiKey: "API Key（留空保持不变，仅存于本机 0600 配置）",
  lblApiKeyConfigured: "已配置",
  lblApiKeyEmpty: "未配置（本机回环地址可免 Key）",
  lblClearKey: "清除密钥",
  lblFetchModels: "拉取模型列表",
  lblFetchingModels: "拉取中…",
  lblUseLocalCcAuth: "指向 api.commandcode.ai 时允许读取 ~/.commandcode/auth.json",
  lblSave: "保存配置",
  lblSaving: "保存中…",
  lblTest: "测试当前引擎",
  lblTesting: "测试中…",
  antigravityThinNotice:
    "安全说明（Thin Client 模式）：直接通过官方 `agy acp --disable-telemetry` JSON-RPC 通信，绝不调用 `agy -p` 轮询，不注入自定义 systemPrompt 或 MCP/工具定义，不读取私有 OAuth 数据库，遇到工具权限请求立即拒绝，进程组退出自动回收。建议搭配轻量模型（如 gemini-3.8-flash + low 思考）使用。",
  commandCodeNotice:
    "Command Code Provider API 官方地址为 https://api.commandcode.ai/provider/v1（Auto 协议会自动将 Claude 模型路由至 /messages、其余模型路由至 /chat/completions）。若使用 Go 套餐或本地兼容网关（如 127.0.0.1 代理），直接修改上方 Base URL 即可。",
  mimoNotice:
    "小米 MiMo Token Plan 专属密钥以 tp- 或 ttp- 开头（对应 token-plan-cn/sgp/ams.xiaomimimo.com/v1），与按量付费密钥 sk-（api.xiaomimimo.com/v1）不可混用。",
};

const EN_COPY: PredictorCopy = {
  pillLabel: "Predict",
  pillTitle: "Prompt predictions & optimizer",
  popoverTitle: "Predicted Next Prompts",
  settingsTitle: "Prompt Predictor",
  cmdSettings: "Prompt Predictor: Open Settings",
  cmdPredict: "Prompt Predictor: Predict Next Prompt Now",
  cmdOptimize: "Prompt Predictor: Optimize Current Draft",
  cmdToggleSession: "Prompt Predictor: Toggle Auto-Predict for Session",
  slashPredictDesc: "Predict next prompt suggestions using the configured model",
  slashEnhanceDesc: "Optimize and clarify your rough prompt draft",
  slashEnhanceHint: "<draft>",
  autoOn: "Auto",
  autoOff: "Paused",
  optimizeDraft: "✨ Optimize Current Input",
  optimizePlaceholder: "Type a rough draft in composer to optimize",
  optimizing: "Optimizing…",
  undo: "Undo",
  clear: "Clear",
  suggestionsHeading: "Suggested Follow-Ups",
  refresh: "↻ Refresh",
  refreshing: "Predicting…",
  emptyPaused: "Auto-predict is paused for this session. Toggle Auto above or click Refresh.",
  emptyDefault: "No predictions yet. Suggestions appear after completed turns, or click Refresh.",
  tabHint: "Press Tab in an empty desktop composer to accept #1",
  tabOrArrowHint: "Press Tab or → in an empty desktop composer to accept #1",
  tabCycleHint: "Press Tab to accept, Alt+[ / ] to cycle candidates",
  tabOrArrowCycleHint: "Press Tab or → to accept, Alt+[ / ] to cycle candidates",
  chipHint: "Tap chips to select & merge, or ↵ to send one",
  timelineChips: "Chips",
  timelineCards: "Cards",
  send: "Send",
  sending: "Sending…",
  fill: "Fill",
  append: "Append",
  copy: "Copy",
  copied: "Copied",
  selectedSummary: "{count} selected",
  includeDraft: "+ Current draft",
  clearSelection: "Clear",
  mergeSend: "Send merged",
  mergeFill: "Fill merged",
  mergeAi: "✨ AI Merge",
  mergingAi: "Merging…",
  mergedToast: "Merged with {model}",
  appendedToast: "Appended to composer draft",
  selectForMerge: "Select to merge",
  sessionDisabledToast: "Auto-predict paused for this session",
  sessionEnabledToast: "Auto-predict resumed for this session",
  savedToast: "Prompt Predictor settings saved",
  testOkToast: "Connection OK ({ms}ms): {sample}",
  testFailToast: "Test failed: {error}",
  fetchModelsOkToast: "Fetched {count} model(s)",
  fetchModelsFailToast: "Failed to fetch models: {error}",
  optimizedToast: "Optimized with {model}",
  emptyDraftError: "Composer is empty. Enter a draft first.",
  backendLabels: {
    "antigravity-acp": "Gemini Antigravity (ACP Thin Client)",
    codex: "Codex CLI",
    claude: "Claude Code CLI",
    deepseek: "DeepSeek Official API",
    "xiaomi-mimo": "Xiaomi MiMo Token / API",
    "command-code": "Command Code Go / Provider API",
    "custom-api": "Custom Compatible API",
  },
  secGeneral: "General",
  secEngine: "Prediction Backend (CLI Provider or Direct API)",
  secEngineConfig: "Backend Configuration",
  lblEnabled: "Enable Prompt Predictor",
  lblTriggerMode: "Trigger Mode",
  lblDisplayMode: "Display Mode",
  lblTimelineStyle: "Timeline Card Style",
  lblMaxSuggestions: "Suggestions Count",
  lblLanguage: "Output Language",
  lblSkipBackground: "Skip background & subagents",
  lblAutoPrefill: "Auto-prefill #1 directly into composer",
  lblAcceptWithRightArrow: "Accept placeholder with Right Arrow (→) when empty",
  lblCliProviders: "Local CLI Providers (reuse existing CLI login)",
  lblApiProviders: "Direct HTTP APIs (fast, tool-free, per-endpoint key binding)",
  lblModel: "Model",
  lblThinking: "Thinking Level",
  lblReasoning: "Reasoning Effort",
  lblSubPresets: "Quick Presets",
  lblBaseUrl: "API Base URL",
  lblProtocol: "API Protocol",
  lblApiKey: "API Key (leave blank to keep existing; stored 0600 locally)",
  lblApiKeyConfigured: "Configured",
  lblApiKeyEmpty: "Not set (optional for loopback URLs)",
  lblClearKey: "Clear Key",
  lblFetchModels: "Fetch Models",
  lblFetchingModels: "Fetching…",
  lblUseLocalCcAuth: "Allow reading ~/.commandcode/auth.json for api.commandcode.ai",
  lblSave: "Save Settings",
  lblSaving: "Saving…",
  lblTest: "Test Backend",
  lblTesting: "Testing…",
  antigravityThinNotice:
    "Thin Client Safety: Communicates directly over official `agy acp --disable-telemetry` JSON-RPC. Never invokes `agy -p`, never injects custom systemPrompt or MCP/tools, never reads private OAuth DBs, immediately rejects tool permissions, and reaps POSIX process groups cleanly. Recommended with fast models (e.g. gemini-3.8-flash + low thinking).",
  commandCodeNotice:
    "Official Command Code Provider API is https://api.commandcode.ai/provider/v1 (Auto protocol routes Claude models to /messages and others to /chat/completions). For Go plans or local gateways (e.g. 127.0.0.1 proxy), customize the Base URL above.",
  mimoNotice:
    "Xiaomi MiMo Token Plan keys start with tp- or ttp- (use token-plan-cn/sgp/ams.xiaomimimo.com/v1) and are separate from pay-as-you-go sk- keys (api.xiaomimimo.com/v1).",
};

export function usePredictorCopy(overrideLang?: LanguageMode): { copy: PredictorCopy; isZh: boolean } {
  const { locale } = useTranslation(localeBundle);
  const isZh =
    overrideLang === "zh"
      ? true
      : overrideLang === "en"
        ? false
        : typeof locale === "string" && locale.toLowerCase().startsWith("zh");
  return { copy: isZh ? ZH_COPY : EN_COPY, isZh };
}

export function formatTemplate(template: string, vars: Record<string, string | number>): string {
  let out = template;
  for (const [key, val] of Object.entries(vars)) {
    out = out.replace(`{${key}}`, String(val));
  }
  return out;
}
