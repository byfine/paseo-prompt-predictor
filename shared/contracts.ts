import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const COMPOSER_METADATA_KEY = "paseo-prompt-predictor";
export const SESSION_DISABLED_METADATA_KEY = "paseo-prompt-predictor-disabled";
export const PREDICTION_ROW_KIND = "prompt-predictor";
export const PREDICTION_ROW_VERSION = 1;

export const BackendIdSchema = z.enum([
  "antigravity-acp",
  "codex",
  "claude",
  "deepseek",
  "xiaomi-mimo",
  "command-code",
  "custom-api",
]);
export type BackendId = z.infer<typeof BackendIdSchema>;

export const ApiProtocolSchema = z.enum(["auto", "openai", "anthropic"]);
export type ApiProtocol = z.infer<typeof ApiProtocolSchema>;

export const DisplayModeSchema = z.enum(["both", "placeholder", "pill", "timeline"]);
export type DisplayMode = z.infer<typeof DisplayModeSchema>;

export const TimelineStyleSchema = z.enum(["chips", "cards"]);
export type TimelineStyle = z.infer<typeof TimelineStyleSchema>;

export const TriggerModeSchema = z.enum(["auto", "manual"]);
export type TriggerMode = z.infer<typeof TriggerModeSchema>;

export const LanguageModeSchema = z.enum(["auto", "zh", "en"]);
export type LanguageMode = z.infer<typeof LanguageModeSchema>;

export const PredictionItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  prompt: z.string(),
  reason: z.string().optional(),
});
export type PredictionItem = z.infer<typeof PredictionItemSchema>;

export const PredictionBundleSchema = z.object({
  status: z.enum(["ready", "dismissed"]).default("ready"),
  turnId: z.string(),
  backend: BackendIdSchema,
  model: z.string(),
  generatedAt: z.string(),
  suggestions: z.array(PredictionItemSchema),
});
export type PredictionBundle = z.infer<typeof PredictionBundleSchema>;

export interface ApiSubPreset {
  id: string;
  label: string;
  baseUrl: string;
  protocol: ApiProtocol;
  defaultModel: string;
  models: string[];
  hint?: string;
}

export interface ApiBackendDefaults {
  baseUrl: string;
  protocol: ApiProtocol;
  model: string;
  models: string[];
  subPresets: ApiSubPreset[];
}

export const API_BACKEND_DEFAULTS: Record<
  "deepseek" | "xiaomi-mimo" | "command-code" | "custom-api",
  ApiBackendDefaults
> = {
  deepseek: {
    baseUrl: "https://api.deepseek.com/v1",
    protocol: "openai",
    model: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner", "deepseek-flash"],
    subPresets: [
      {
        id: "deepseek-openai",
        label: "DeepSeek 官方 (OpenAI 兼容)",
        baseUrl: "https://api.deepseek.com/v1",
        protocol: "openai",
        defaultModel: "deepseek-chat",
        models: ["deepseek-chat", "deepseek-reasoner"],
      },
      {
        id: "deepseek-anthropic",
        label: "DeepSeek 官方 (Anthropic 兼容)",
        baseUrl: "https://api.deepseek.com/anthropic",
        protocol: "anthropic",
        defaultModel: "deepseek-flash",
        models: ["deepseek-flash", "deepseek-chat"],
      },
    ],
  },
  "xiaomi-mimo": {
    baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
    protocol: "openai",
    model: "mimo-v2.6-flash",
    models: ["mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.5-pro"],
    subPresets: [
      {
        id: "mimo-tp-cn",
        label: "小米 MiMo Token Plan · 中国区 (OpenAI)",
        baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
        protocol: "openai",
        defaultModel: "mimo-v2.6-flash",
        models: ["mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.5-pro"],
        hint: "使用 Token Plan 专属密钥 (tp-... / ttp-...)",
      },
      {
        id: "mimo-tp-cn-anthropic",
        label: "小米 MiMo Token Plan · 中国区 (Anthropic)",
        baseUrl: "https://token-plan-cn.xiaomimimo.com/anthropic",
        protocol: "anthropic",
        defaultModel: "mimo-v2.6-flash",
        models: ["mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.5-pro"],
      },
      {
        id: "mimo-tp-sgp",
        label: "小米 MiMo Token Plan · 新加坡",
        baseUrl: "https://token-plan-sgp.xiaomimimo.com/v1",
        protocol: "openai",
        defaultModel: "mimo-v2.6-flash",
        models: ["mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.5-pro"],
      },
      {
        id: "mimo-tp-ams",
        label: "小米 MiMo Token Plan · 欧洲",
        baseUrl: "https://token-plan-ams.xiaomimimo.com/v1",
        protocol: "openai",
        defaultModel: "mimo-v2.6-flash",
        models: ["mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.5-pro"],
      },
      {
        id: "mimo-payg",
        label: "小米 MiMo 标准 API (按量付费 sk-...)",
        baseUrl: "https://api.xiaomimimo.com/v1",
        protocol: "openai",
        defaultModel: "mimo-v2.6-flash",
        models: ["mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.5-pro"],
      },
    ],
  },
  "command-code": {
    baseUrl: "https://api.commandcode.ai/provider/v1",
    protocol: "auto",
    model: "deepseek/deepseek-v4.1-flash",
    models: [
      "deepseek/deepseek-v4.1-flash",
      "deepseek/deepseek-v4-flash",
      "minimax/minimax-m3.1-flash:free",
      "qwen/qwen-4-max",
      "commandcode-messages/claude-sonnet-5",
    ],
    subPresets: [
      {
        id: "cc-provider",
        label: "Command Code Provider API (官方)",
        baseUrl: "https://api.commandcode.ai/provider/v1",
        protocol: "auto",
        defaultModel: "deepseek/deepseek-v4.1-flash",
        models: [
          "deepseek/deepseek-v4.1-flash",
          "deepseek/deepseek-v4-flash",
          "minimax/minimax-m3.1-flash:free",
          "qwen/qwen-4-max",
          "commandcode-messages/claude-sonnet-5",
        ],
        hint: "自动分流：Claude 模型走 /messages，其余模型走 /chat/completions；也支持自定义 Go 网关地址",
      },
      {
        id: "cc-local-gw",
        label: "本地代理 / Go 兼容网关 (localhost)",
        baseUrl: "http://127.0.0.1:3425/v1",
        protocol: "openai",
        defaultModel: "auto/deepseek-flash",
        models: ["auto/deepseek-flash", "auto/deepseek-v4.1-flash-ultrafast", "auto/deepseek-v4-flash"],
      },
    ],
  },
  "custom-api": {
    baseUrl: "https://apis.opengateway.ai/v1",
    protocol: "openai",
    model: "deepseek/deepseek-v4.1-flash-ultrafast",
    models: ["deepseek/deepseek-v4.1-flash-ultrafast", "z-ai/glm-5.3-flash-ultrafast"],
    subPresets: [
      {
        id: "opengateway",
        label: "OpenGateway",
        baseUrl: "https://apis.opengateway.ai/v1",
        protocol: "openai",
        defaultModel: "deepseek/deepseek-v4.1-flash-ultrafast",
        models: ["deepseek/deepseek-v4.1-flash-ultrafast", "z-ai/glm-5.3-flash-ultrafast"],
      },
      {
        id: "openai",
        label: "OpenAI 官方",
        baseUrl: "https://api.openai.com/v1",
        protocol: "openai",
        defaultModel: "gpt-4o-mini",
        models: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1-nano"],
      },
      {
        id: "openrouter",
        label: "OpenRouter",
        baseUrl: "https://openrouter.ai/api/v1",
        protocol: "openai",
        defaultModel: "openai/gpt-4o-mini",
        models: ["openai/gpt-4o-mini", "google/gemini-2.5-flash", "deepseek/deepseek-chat"],
      },
      {
        id: "ollama",
        label: "Ollama (本机)",
        baseUrl: "http://127.0.0.1:11434/v1",
        protocol: "openai",
        defaultModel: "qwen2.5:7b",
        models: ["qwen2.5:7b", "llama3.2:3b"],
      },
    ],
  },
};

export const ApiProfileConfigSchema = z.object({
  baseUrl: z.string(),
  protocol: ApiProtocolSchema,
  model: z.string(),
  hasApiKey: z.boolean(),
  apiKeyPreview: z.string(),
  useLocalCommandCodeAuth: z.boolean().optional(),
});
export type ApiProfileConfig = z.infer<typeof ApiProfileConfigSchema>;

export const PredictorConfigPublicSchema = z.object({
  enabled: z.boolean(),
  triggerMode: TriggerModeSchema,
  backend: BackendIdSchema,
  displayMode: DisplayModeSchema,
  timelineStyle: TimelineStyleSchema,
  maxSuggestions: z.number().int().min(1).max(4),
  language: LanguageModeSchema,
  minUserMessages: z.number().int().min(1).max(5),
  skipBackgroundAgents: z.boolean(),
  onlySourceProviders: z.array(z.string()),
  autoPrefillComposer: z.boolean(),
  acceptWithRightArrow: z.boolean(),
  // CLI provider models
  antigravityModel: z.string(),
  antigravityThinking: z.string(),
  codexModel: z.string(),
  codexReasoningEffort: z.string(),
  claudeModel: z.string(),
  // Direct API profiles (keys masked)
  apiProfiles: z.object({
    deepseek: ApiProfileConfigSchema,
    "xiaomi-mimo": ApiProfileConfigSchema,
    "command-code": ApiProfileConfigSchema,
    "custom-api": ApiProfileConfigSchema,
  }),
});
export type PredictorConfigPublic = z.infer<typeof PredictorConfigPublicSchema>;

export const getConfigRpc = defineRpc({
  name: "prompt_predictor.config.get",
  input: z.object({}),
  output: PredictorConfigPublicSchema,
});

export const saveConfigRpc = defineRpc({
  name: "prompt_predictor.config.save",
  input: z.object({
    enabled: z.boolean().optional(),
    triggerMode: TriggerModeSchema.optional(),
    backend: BackendIdSchema.optional(),
    displayMode: DisplayModeSchema.optional(),
    timelineStyle: TimelineStyleSchema.optional(),
    maxSuggestions: z.number().int().min(1).max(4).optional(),
    language: LanguageModeSchema.optional(),
    minUserMessages: z.number().int().min(1).max(5).optional(),
    skipBackgroundAgents: z.boolean().optional(),
    onlySourceProviders: z.array(z.string()).optional(),
    autoPrefillComposer: z.boolean().optional(),
    acceptWithRightArrow: z.boolean().optional(),
    antigravityModel: z.string().trim().optional(),
    antigravityThinking: z.string().trim().optional(),
    codexModel: z.string().trim().optional(),
    codexReasoningEffort: z.string().trim().optional(),
    claudeModel: z.string().trim().optional(),
    apiProfileUpdate: z
      .object({
        backend: z.enum(["deepseek", "xiaomi-mimo", "command-code", "custom-api"]),
        baseUrl: z.string().trim().optional(),
        protocol: ApiProtocolSchema.optional(),
        model: z.string().trim().optional(),
        apiKey: z.string().optional(),
        clearApiKey: z.boolean().optional(),
        useLocalCommandCodeAuth: z.boolean().optional(),
      })
      .optional(),
  }),
  output: PredictorConfigPublicSchema,
});

export const testBackendRpc = defineRpc({
  name: "prompt_predictor.backend.test",
  input: z.object({
    backend: BackendIdSchema.optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    backend: BackendIdSchema,
    model: z.string(),
    latencyMs: z.number(),
    sample: z.string().optional(),
    error: z.string().optional(),
  }),
});

export const listApiModelsRpc = defineRpc({
  name: "prompt_predictor.api.models",
  input: z.object({
    backend: z.enum(["deepseek", "xiaomi-mimo", "command-code", "custom-api"]),
    baseUrl: z.string().trim().optional(),
    apiKey: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    models: z.array(z.string()),
    error: z.string().optional(),
  }),
});

export const generatePredictionsRpc = defineRpc({
  name: "prompt_predictor.generate",
  input: z.object({
    agentId: z.string().min(1),
    turnId: z.string().optional(),
    cwd: z.string().optional(),
    previousPrompts: z.array(z.string()).optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    backend: BackendIdSchema,
    model: z.string(),
    count: z.number(),
    error: z.string().optional(),
  }),
});

export const sendPredictionRpc = defineRpc({
  name: "prompt_predictor.send",
  input: z.object({
    agentId: z.string().min(1),
    prompt: z.string().trim().min(1),
  }),
  output: z.object({
    ok: z.boolean(),
  }),
});

export const setSessionEnabledRpc = defineRpc({
  name: "prompt_predictor.session.set_enabled",
  input: z.object({
    agentId: z.string().min(1),
    enabled: z.boolean(),
  }),
  output: z.object({
    ok: z.boolean(),
    disabled: z.boolean(),
  }),
});

export const optimizePromptRpc = defineRpc({
  name: "prompt_predictor.optimize",
  input: z.object({
    agentId: z.string().min(1),
    draft: z.string().trim().min(1),
    cwd: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    optimized: z.string(),
    backend: BackendIdSchema,
    model: z.string(),
    error: z.string().optional(),
  }),
});

export const mergePromptsRpc = defineRpc({
  name: "prompt_predictor.merge",
  input: z.object({
    agentId: z.string().min(1),
    prompts: z.array(z.string().trim().min(1)).min(1).max(8),
    draft: z.string().optional(),
    cwd: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    merged: z.string(),
    backend: BackendIdSchema,
    model: z.string(),
    error: z.string().optional(),
  }),
});

export function isApiBackend(
  backend: BackendId,
): backend is "deepseek" | "xiaomi-mimo" | "command-code" | "custom-api" {
  return (
    backend === "deepseek" ||
    backend === "xiaomi-mimo" ||
    backend === "command-code" ||
    backend === "custom-api"
  );
}
