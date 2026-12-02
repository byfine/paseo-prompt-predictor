import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import {
  API_BACKEND_DEFAULTS,
  type ApiProtocol,
  type BackendId,
  type DisplayMode,
  type LanguageMode,
  type PredictorConfigPublic,
  type TimelineStyle,
  type TriggerMode,
  type saveConfigRpc,
} from "../shared/contracts";

export type ApiBackendId = "deepseek" | "xiaomi-mimo" | "command-code" | "custom-api";

export interface StoredApiProfile {
  baseUrl: string;
  protocol: ApiProtocol;
  model: string;
  useLocalCommandCodeAuth?: boolean;
}

export interface StoredConfig {
  enabled: boolean;
  triggerMode: TriggerMode;
  backend: BackendId;
  displayMode: DisplayMode;
  timelineStyle: TimelineStyle;
  maxSuggestions: number;
  language: LanguageMode;
  minUserMessages: number;
  skipBackgroundAgents: boolean;
  onlySourceProviders: string[];
  autoPrefillComposer: boolean;
  acceptWithRightArrow: boolean;
  antigravityModel: string;
  antigravityThinking: string;
  codexModel: string;
  codexReasoningEffort: string;
  claudeModel: string;
  apiProfiles: Record<ApiBackendId, StoredApiProfile>;
  /** Bound strictly to `${backend}|${normalizedBaseUrl}` so switching URLs never leaks keys. */
  apiKeysByScope: Record<string, string>;
}

const API_BACKENDS: readonly ApiBackendId[] = [
  "deepseek",
  "xiaomi-mimo",
  "command-code",
  "custom-api",
];

function createDefaultApiProfiles(): Record<ApiBackendId, StoredApiProfile> {
  return {
    deepseek: {
      baseUrl: API_BACKEND_DEFAULTS.deepseek.baseUrl,
      protocol: API_BACKEND_DEFAULTS.deepseek.protocol,
      model: API_BACKEND_DEFAULTS.deepseek.model,
    },
    "xiaomi-mimo": {
      baseUrl: API_BACKEND_DEFAULTS["xiaomi-mimo"].baseUrl,
      protocol: API_BACKEND_DEFAULTS["xiaomi-mimo"].protocol,
      model: API_BACKEND_DEFAULTS["xiaomi-mimo"].model,
    },
    "command-code": {
      baseUrl: API_BACKEND_DEFAULTS["command-code"].baseUrl,
      protocol: API_BACKEND_DEFAULTS["command-code"].protocol,
      model: API_BACKEND_DEFAULTS["command-code"].model,
      useLocalCommandCodeAuth: false,
    },
    "custom-api": {
      baseUrl: API_BACKEND_DEFAULTS["custom-api"].baseUrl,
      protocol: API_BACKEND_DEFAULTS["custom-api"].protocol,
      model: API_BACKEND_DEFAULTS["custom-api"].model,
    },
  };
}

export function createDefaultConfig(): StoredConfig {
  return {
    enabled: true,
    triggerMode: "auto",
    backend: "claude",
    displayMode: "both",
    timelineStyle: "chips",
    maxSuggestions: 3,
    language: "auto",
    minUserMessages: 1,
    skipBackgroundAgents: true,
    onlySourceProviders: [],
    autoPrefillComposer: false,
    acceptWithRightArrow: true,
    antigravityModel: "gemini-3.8-flash",
    antigravityThinking: "low",
    codexModel: "gpt-6-luna",
    codexReasoningEffort: "low",
    claudeModel: "haiku",
    apiProfiles: createDefaultApiProfiles(),
    apiKeysByScope: {},
  };
}

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

export function normalizeApiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:") {
      if (!isLoopbackHost(u.hostname)) return "";
    } else if (u.protocol !== "https:") {
      return "";
    }
    if (u.username || u.password) return "";
    const pathname = u.pathname.replace(/\/+$/, "");
    return `${u.origin.toLowerCase()}${pathname}`;
  } catch {
    return "";
  }
}

export function isLocalEndpoint(urlStr: string): boolean {
  try {
    const u = new URL(urlStr.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return isLoopbackHost(u.hostname);
  } catch {
    return false;
  }
}

export function getPluginDataDir(): string {
  const paseoHome = process.env.PASEO_HOME || path.join(os.homedir(), ".paseo");
  return path.join(paseoHome, "plugin-data", "paseo-prompt-predictor");
}

export function getNeutralWorkdir(): string {
  const dir = path.join(getPluginDataDir(), "neutral-workdir");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getConfigFilePath(): string {
  return path.join(getPluginDataDir(), "config.json");
}

function keyScope(backend: ApiBackendId, baseUrl: string): string {
  const normalized = normalizeApiBaseUrl(baseUrl);
  return normalized ? `${backend}|${normalized}` : "";
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

let cachedEnvKeys: Record<string, string> | null = null;
let cachedEnvKeysMtime = 0;

function readAgentKeysFile(): Record<string, string> {
  const candidate =
    process.env.AGENT_KEYS_FILE?.trim() || path.join(os.homedir(), ".config", "agents", "keys.env");
  try {
    const stat = fs.statSync(candidate);
    if (cachedEnvKeys && stat.mtimeMs === cachedEnvKeysMtime) {
      return cachedEnvKeys;
    }
    const content = fs.readFileSync(candidate, "utf8");
    const parsed: Record<string, string> = {};
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      let v = line.slice(eq + 1).trim();
      if (
        (v.startsWith('"') && v.endsWith('"')) ||
        (v.startsWith("'") && v.endsWith("'"))
      ) {
        v = v.slice(1, -1);
      }
      if (k && v) parsed[k] = v;
    }
    cachedEnvKeys = parsed;
    cachedEnvKeysMtime = stat.mtimeMs;
    return parsed;
  } catch {
    return {};
  }
}

function lookupEnvOrKeysFile(names: string[]): string {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  const fromFile = readAgentKeysFile();
  for (const name of names) {
    const val = fromFile[name]?.trim();
    if (val) return val;
  }
  return "";
}

function readLocalCommandCodeAuthKey(): string {
  try {
    const authPath = path.join(os.homedir(), ".commandcode", "auth.json");
    if (!fs.existsSync(authPath)) return "";
    const parsed = JSON.parse(fs.readFileSync(authPath, "utf8")) as { apiKey?: unknown };
    return typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "";
  } catch {
    return "";
  }
}

function hostnameOf(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function resolveApiKeyForProfile(
  cfg: StoredConfig,
  backend: ApiBackendId,
  overrideBaseUrl?: string,
): string {
  const profile = cfg.apiProfiles[backend];
  const baseUrl = normalizeApiBaseUrl(overrideBaseUrl ?? profile.baseUrl);
  if (!baseUrl) return "";

  const scope = keyScope(backend, baseUrl);
  const stored = scope ? cfg.apiKeysByScope[scope]?.trim() : "";
  if (stored) return stored;

  const host = hostnameOf(baseUrl);
  if (host === "api.deepseek.com") {
    return lookupEnvOrKeysFile(["DEEPSEEK_API_KEY"]);
  }
  if (host.endsWith(".xiaomimimo.com") || host === "api.xiaomimimo.com") {
    if (host.startsWith("token-plan-")) {
      return lookupEnvOrKeysFile(["XIAOMI_TOKEN_PLAN_API_KEY", "MIMO_TOKEN_PLAN_API_KEY", "MIMO_API_KEY"]);
    }
    return lookupEnvOrKeysFile(["MIMO_API_KEY", "XIAOMI_MIMO_API_KEY"]);
  }
  if (host === "api.commandcode.ai") {
    const envKey = lookupEnvOrKeysFile(["CMD_API_KEY", "COMMANDCODE_API_KEY"]);
    if (envKey) return envKey;
    if (profile.useLocalCommandCodeAuth) {
      return readLocalCommandCodeAuthKey();
    }
    return "";
  }
  if (host === "apis.opengateway.ai") {
    return lookupEnvOrKeysFile(["OPENGATEWAY_API_KEY"]);
  }
  if (host === "api.openai.com") {
    return lookupEnvOrKeysFile(["OPENAI_API_KEY"]);
  }
  if (host === "openrouter.ai") {
    return lookupEnvOrKeysFile(["OPENROUTER_API_KEY"]);
  }

  return "";
}

export function loadConfig(filePath = getConfigFilePath()): StoredConfig {
  const defaults = createDefaultConfig();
  try {
    if (!fs.existsSync(filePath)) return defaults;
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<StoredConfig>;

    const apiProfiles = createDefaultApiProfiles();
    if (raw.apiProfiles && typeof raw.apiProfiles === "object") {
      for (const id of API_BACKENDS) {
        const entry = raw.apiProfiles[id];
        if (!entry || typeof entry !== "object") continue;
        const normalized = typeof entry.baseUrl === "string" ? normalizeApiBaseUrl(entry.baseUrl) : "";
        apiProfiles[id] = {
          baseUrl: normalized || apiProfiles[id].baseUrl,
          protocol:
            entry.protocol === "auto" || entry.protocol === "openai" || entry.protocol === "anthropic"
              ? entry.protocol
              : apiProfiles[id].protocol,
          model: typeof entry.model === "string" && entry.model.trim() ? entry.model.trim() : apiProfiles[id].model,
          ...(id === "command-code"
            ? { useLocalCommandCodeAuth: Boolean(entry.useLocalCommandCodeAuth) }
            : {}),
        };
      }
    }

    const apiKeysByScope: Record<string, string> = {};
    if (raw.apiKeysByScope && typeof raw.apiKeysByScope === "object" && !Array.isArray(raw.apiKeysByScope)) {
      for (const [scope, value] of Object.entries(raw.apiKeysByScope)) {
        if (typeof value === "string" && value.trim()) {
          apiKeysByScope[scope] = value.trim();
        }
      }
    }

    const validBackends = new Set<BackendId>([
      "antigravity-acp",
      "codex",
      "claude",
      "deepseek",
      "xiaomi-mimo",
      "command-code",
      "custom-api",
    ]);

    return {
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : defaults.enabled,
      triggerMode: raw.triggerMode === "auto" || raw.triggerMode === "manual" ? raw.triggerMode : defaults.triggerMode,
      backend:
        typeof raw.backend === "string" && validBackends.has(raw.backend as BackendId)
          ? (raw.backend as BackendId)
          : defaults.backend,
      displayMode:
        raw.displayMode === "both" ||
        raw.displayMode === "placeholder" ||
        raw.displayMode === "pill" ||
        raw.displayMode === "timeline"
          ? raw.displayMode
          : defaults.displayMode,
      timelineStyle:
        raw.timelineStyle === "chips" || raw.timelineStyle === "cards"
          ? raw.timelineStyle
          : defaults.timelineStyle,
      maxSuggestions:
        typeof raw.maxSuggestions === "number" && raw.maxSuggestions >= 1 && raw.maxSuggestions <= 4
          ? Math.round(raw.maxSuggestions)
          : defaults.maxSuggestions,
      language:
        raw.language === "auto" || raw.language === "zh" || raw.language === "en"
          ? raw.language
          : defaults.language,
      minUserMessages:
        typeof raw.minUserMessages === "number" && raw.minUserMessages >= 1 && raw.minUserMessages <= 5
          ? Math.round(raw.minUserMessages)
          : defaults.minUserMessages,
      skipBackgroundAgents:
        typeof raw.skipBackgroundAgents === "boolean"
          ? raw.skipBackgroundAgents
          : defaults.skipBackgroundAgents,
      onlySourceProviders: Array.isArray(raw.onlySourceProviders)
        ? raw.onlySourceProviders.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        : defaults.onlySourceProviders,
      autoPrefillComposer:
        typeof raw.autoPrefillComposer === "boolean"
          ? raw.autoPrefillComposer
          : defaults.autoPrefillComposer,
      acceptWithRightArrow:
        typeof raw.acceptWithRightArrow === "boolean"
          ? raw.acceptWithRightArrow
          : defaults.acceptWithRightArrow,
      antigravityModel:
        typeof raw.antigravityModel === "string" && raw.antigravityModel.trim()
          ? raw.antigravityModel.trim()
          : defaults.antigravityModel,
      antigravityThinking:
        typeof raw.antigravityThinking === "string" && raw.antigravityThinking.trim()
          ? raw.antigravityThinking.trim()
          : defaults.antigravityThinking,
      codexModel:
        typeof raw.codexModel === "string" && raw.codexModel.trim()
          ? raw.codexModel.trim()
          : defaults.codexModel,
      codexReasoningEffort:
        typeof raw.codexReasoningEffort === "string" && raw.codexReasoningEffort.trim()
          ? raw.codexReasoningEffort.trim()
          : defaults.codexReasoningEffort,
      claudeModel:
        typeof raw.claudeModel === "string" && raw.claudeModel.trim()
          ? raw.claudeModel.trim()
          : defaults.claudeModel,
      apiProfiles,
      apiKeysByScope,
    };
  } catch {
    return defaults;
  }
}

export function writeConfig(cfg: StoredConfig, filePath = getConfigFilePath()): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

export function toPublicConfig(cfg: StoredConfig): PredictorConfigPublic {
  const buildApiPublic = (id: ApiBackendId) => {
    const profile = cfg.apiProfiles[id];
    const effective = resolveApiKeyForProfile(cfg, id);
    return {
      baseUrl: profile.baseUrl,
      protocol: profile.protocol,
      model: profile.model,
      hasApiKey: Boolean(effective),
      apiKeyPreview: effective ? maskApiKey(effective) : "",
      ...(id === "command-code"
        ? { useLocalCommandCodeAuth: Boolean(profile.useLocalCommandCodeAuth) }
        : {}),
    };
  };

  return {
    enabled: cfg.enabled,
    triggerMode: cfg.triggerMode,
    backend: cfg.backend,
    displayMode: cfg.displayMode,
    timelineStyle: cfg.timelineStyle,
    maxSuggestions: cfg.maxSuggestions,
    language: cfg.language,
    minUserMessages: cfg.minUserMessages,
    skipBackgroundAgents: cfg.skipBackgroundAgents,
    onlySourceProviders: cfg.onlySourceProviders,
    autoPrefillComposer: cfg.autoPrefillComposer,
    acceptWithRightArrow: cfg.acceptWithRightArrow,
    antigravityModel: cfg.antigravityModel,
    antigravityThinking: cfg.antigravityThinking,
    codexModel: cfg.codexModel,
    codexReasoningEffort: cfg.codexReasoningEffort,
    claudeModel: cfg.claudeModel,
    apiProfiles: {
      deepseek: buildApiPublic("deepseek"),
      "xiaomi-mimo": buildApiPublic("xiaomi-mimo"),
      "command-code": buildApiPublic("command-code"),
      "custom-api": buildApiPublic("custom-api"),
    },
  };
}

export function saveConfigUpdate(
  input: RpcInput<typeof saveConfigRpc>,
  filePath = getConfigFilePath(),
): PredictorConfigPublic {
  const cfg = loadConfig(filePath);
  if (typeof input.enabled === "boolean") cfg.enabled = input.enabled;
  if (input.triggerMode) cfg.triggerMode = input.triggerMode;
  if (input.backend) cfg.backend = input.backend;
  if (input.displayMode) cfg.displayMode = input.displayMode;
  if (input.timelineStyle) cfg.timelineStyle = input.timelineStyle;
  if (typeof input.maxSuggestions === "number") cfg.maxSuggestions = input.maxSuggestions;
  if (input.language) cfg.language = input.language;
  if (typeof input.minUserMessages === "number") cfg.minUserMessages = input.minUserMessages;
  if (typeof input.skipBackgroundAgents === "boolean") {
    cfg.skipBackgroundAgents = input.skipBackgroundAgents;
  }
  if (Array.isArray(input.onlySourceProviders)) {
    cfg.onlySourceProviders = input.onlySourceProviders
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof input.autoPrefillComposer === "boolean") {
    cfg.autoPrefillComposer = input.autoPrefillComposer;
  }
  if (typeof input.acceptWithRightArrow === "boolean") {
    cfg.acceptWithRightArrow = input.acceptWithRightArrow;
  }
  if (typeof input.antigravityModel === "string" && input.antigravityModel.trim()) {
    cfg.antigravityModel = input.antigravityModel.trim();
  }
  if (typeof input.antigravityThinking === "string" && input.antigravityThinking.trim()) {
    cfg.antigravityThinking = input.antigravityThinking.trim();
  }
  if (typeof input.codexModel === "string" && input.codexModel.trim()) {
    cfg.codexModel = input.codexModel.trim();
  }
  if (typeof input.codexReasoningEffort === "string" && input.codexReasoningEffort.trim()) {
    cfg.codexReasoningEffort = input.codexReasoningEffort.trim();
  }
  if (typeof input.claudeModel === "string" && input.claudeModel.trim()) {
    cfg.claudeModel = input.claudeModel.trim();
  }

  if (input.apiProfileUpdate) {
    const upd = input.apiProfileUpdate;
    const profile = cfg.apiProfiles[upd.backend];
    if (typeof upd.baseUrl === "string" && upd.baseUrl.trim()) {
      const normalized = normalizeApiBaseUrl(upd.baseUrl);
      if (!normalized) {
        throw new Error(
          "Invalid API Base URL: remote endpoints must use https:// (plain http:// is only allowed for localhost / 127.0.0.1 / [::1]).",
        );
      }
      profile.baseUrl = normalized;
    }
    if (upd.protocol) profile.protocol = upd.protocol;
    if (typeof upd.model === "string" && upd.model.trim()) {
      profile.model = upd.model.trim();
    }
    if (upd.backend === "command-code" && typeof upd.useLocalCommandCodeAuth === "boolean") {
      profile.useLocalCommandCodeAuth = upd.useLocalCommandCodeAuth;
    }
    const scope = keyScope(upd.backend, profile.baseUrl);
    if (scope) {
      if (upd.clearApiKey) {
        delete cfg.apiKeysByScope[scope];
      } else if (typeof upd.apiKey === "string" && upd.apiKey.trim()) {
        cfg.apiKeysByScope[scope] = upd.apiKey.trim();
      }
    }
  }

  writeConfig(cfg, filePath);
  return toPublicConfig(cfg);
}

export function activeModelForBackend(cfg: StoredConfig, backend: BackendId = cfg.backend): string {
  switch (backend) {
    case "antigravity-acp":
      return cfg.antigravityModel;
    case "codex":
      return cfg.codexModel;
    case "claude":
      return cfg.claudeModel;
    case "deepseek":
    case "xiaomi-mimo":
    case "command-code":
    case "custom-api":
      return cfg.apiProfiles[backend].model;
  }
}
