import { randomUUID } from "node:crypto";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import {
  type BackendId,
  COMPOSER_METADATA_KEY,
  PREDICTION_ROW_KIND,
  PREDICTION_ROW_VERSION,
  type PredictionBundle,
  type PredictionItem,
  SESSION_DISABLED_METADATA_KEY,
  isApiBackend,
} from "../shared/contracts";
import {
  type ApiBackendId,
  type StoredConfig,
  activeModelForBackend,
  loadConfig,
  resolveApiKeyForProfile,
} from "./config";
import {
  buildMergePromptPair,
  buildOptimizePromptPair,
  buildPredictionPromptPair,
  parsePredictionsFromModel,
} from "./parser";
import { composeMergedPrompt } from "../shared/merge";
import { disposeAntigravityAcpPool, runAntigravityAcp } from "./providers/antigravity-acp";
import { runClaudeCli } from "./providers/claude-cli";
import { runCodexCli } from "./providers/codex-cli";
import { fetchApiModels, runDirectApi } from "./providers/direct-api";
import {
  type TimelineItemLike,
  buildTranscriptFromItems,
  detectLanguage,
  readCompactGitStatus,
} from "./transcript";

type PaseoServerApi = PluginHandlerContext["paseo"];

const MAX_CONCURRENT_PREDICTIONS = 2;
const GENERATION_TIMEOUT_MS = 28_000;
const MIN_RUN_BUDGET_MS = 5_000;
const RECENT_TIMELINE_LIMIT = 50;

function log(message: string): void {
  console.log(`[prompt-predictor] ${message}`);
}

function logError(message: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`[prompt-predictor] ${message}: ${detail}`);
}

type Release = () => void;

function createSlots(limit: number) {
  let free = limit;
  const waiters: Array<(granted: boolean) => void> = [];

  function grant(): Release {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = waiters.shift();
      if (next) next(true);
      else free += 1;
    };
  }

  return {
    acquire(signal: AbortSignal, waitMs: number): Promise<Release | null> {
      if (signal.aborted) return Promise.resolve(null);
      if (free > 0) {
        free -= 1;
        return Promise.resolve(grant());
      }
      return new Promise((resolve) => {
        const settle = (granted: boolean) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", onAbort);
          const idx = waiters.indexOf(settle);
          if (idx !== -1) waiters.splice(idx, 1);
          resolve(granted ? grant() : null);
        };
        const onAbort = () => settle(false);
        const timer = setTimeout(onAbort, Math.max(0, waitMs));
        signal.addEventListener("abort", onAbort, { once: true });
        waiters.push(settle);
      });
    },
  };
}

interface AgentTrack {
  controller: AbortController | null;
  liveRowId: string | null;
  seq: number;
}

const slots = createSlots(MAX_CONCURRENT_PREDICTIONS);
const agentTracks = new Map<string, AgentTrack>();

function trackOf(agentId: string): AgentTrack {
  let track = agentTracks.get(agentId);
  if (!track) {
    track = { controller: null, liveRowId: null, seq: 0 };
    agentTracks.set(agentId, track);
  }
  return track;
}

export function isSessionDisabled(agent: { metadata?: Record<string, unknown> | null }): boolean {
  return Boolean(agent.metadata?.[SESSION_DISABLED_METADATA_KEY]);
}

export async function runBackendText(params: {
  cfg: StoredConfig;
  backend?: BackendId;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  timeoutMs: number;
  signal: AbortSignal;
}): Promise<{ text: string; backend: BackendId; model: string }> {
  const backend = params.backend ?? params.cfg.backend;
  const model = activeModelForBackend(params.cfg, backend);

  if (backend === "antigravity-acp") {
    // Pure Thin Client: pass instruction & excerpt as a regular user prompt with zero systemPrompt override.
    const plainPrompt = `${params.systemPrompt}\n\n${params.userPrompt}`;
    const text = await runAntigravityAcp({
      prompt: plainPrompt,
      model: params.cfg.antigravityModel,
      thinking: params.cfg.antigravityThinking,
      timeoutMs: params.timeoutMs,
      signal: params.signal,
    });
    return { text, backend, model };
  }

  if (backend === "codex") {
    const text = await runCodexCli({
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      model: params.cfg.codexModel,
      reasoningEffort: params.cfg.codexReasoningEffort,
      timeoutMs: params.timeoutMs,
      signal: params.signal,
    });
    return { text, backend, model };
  }

  if (backend === "claude") {
    const text = await runClaudeCli({
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      model: params.cfg.claudeModel,
      timeoutMs: params.timeoutMs,
      signal: params.signal,
    });
    return { text, backend, model };
  }

  const profile = params.cfg.apiProfiles[backend];
  const apiKey = resolveApiKeyForProfile(params.cfg, backend);
  const text = await runDirectApi({
    baseUrl: profile.baseUrl,
    protocol: profile.protocol,
    apiKey,
    model: profile.model,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    temperature: params.temperature,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
  });
  return { text, backend, model };
}

async function isAgentIdleAndReady(paseo: PaseoServerApi, agentId: string): Promise<boolean> {
  try {
    const refreshed = await paseo.agents.ref(agentId).refresh();
    const agent = refreshed?.agent;
    if (!agent) return false;
    if (agent.status !== "idle") return false;
    if (agent.activeTurn != null) return false;
    if (Array.isArray(agent.pendingPermissions) && agent.pendingPermissions.length > 0) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function readConversation(
  paseo: PaseoServerApi,
  agentId: string,
  cwd: string | null | undefined,
  cfg: StoredConfig,
) {
  const page = await paseo.agents
    .ref(agentId)
    .timeline.refetch({ direction: "tail", limit: RECENT_TIMELINE_LIMIT });
  const items = (page.entries ?? []).map((entry) => entry.item as TimelineItemLike);
  const built = buildTranscriptFromItems(items);
  const resolvedCwd = cwd || (page as { agent?: { cwd?: string } }).agent?.cwd || null;
  const gitSummary = await readCompactGitStatus(resolvedCwd);
  const lang = detectLanguage(cfg.language, built.latestUserText, built.latestAssistantText);
  return {
    ...built,
    hasOlder: Boolean(page.hasOlder),
    gitSummary,
    lang,
  };
}

export async function clearAgentPredictions(paseo: PaseoServerApi, agentId: string): Promise<void> {
  const track = trackOf(agentId);
  track.seq += 1;
  track.controller?.abort();
  track.controller = null;

  const rowId = track.liveRowId;
  track.liveRowId = null;

  const agentRef = paseo.agents.ref(agentId);
  await Promise.allSettled([
    agentRef.setMetadata({ [COMPOSER_METADATA_KEY]: null }),
    rowId
      ? agentRef.timeline.append({
          type: "plugin",
          id: rowId,
          kind: PREDICTION_ROW_KIND,
          version: PREDICTION_ROW_VERSION,
          data: {
            status: "dismissed",
            turnId: "",
            backend: "claude",
            model: "",
            generatedAt: new Date().toISOString(),
            suggestions: [],
          } satisfies PredictionBundle,
        })
      : Promise.resolve(),
  ]);
}

export async function setSessionAutoEnabled(
  paseo: PaseoServerApi,
  agentId: string,
  enabled: boolean,
): Promise<{ ok: boolean; disabled: boolean }> {
  if (!enabled) {
    await clearAgentPredictions(paseo, agentId);
    await paseo.agents.ref(agentId).setMetadata({
      [SESSION_DISABLED_METADATA_KEY]: true,
    });
    return { ok: true, disabled: true };
  }
  await paseo.agents.ref(agentId).setMetadata({
    [SESSION_DISABLED_METADATA_KEY]: null,
  });
  return { ok: true, disabled: false };
}

export async function generatePredictions(params: {
  paseo: PaseoServerApi;
  agentId: string;
  turnId?: string | null;
  cwd?: string | null;
  sourceProvider?: string | null;
  parentAgentId?: string | null;
  isBackground?: boolean;
  previousPrompts?: string[];
  force?: boolean;
  hookSignal?: AbortSignal;
}): Promise<{
  ok: boolean;
  backend: BackendId;
  model: string;
  count: number;
  error?: string;
}> {
  const cfg = loadConfig();
  const model = activeModelForBackend(cfg);

  if (!params.force) {
    if (!cfg.enabled || cfg.triggerMode === "manual") {
      return { ok: false, backend: cfg.backend, model, count: 0 };
    }
    if (params.parentAgentId) {
      return { ok: false, backend: cfg.backend, model, count: 0 };
    }
    if (cfg.skipBackgroundAgents && params.isBackground) {
      return { ok: false, backend: cfg.backend, model, count: 0 };
    }
    if (
      cfg.onlySourceProviders.length > 0 &&
      params.sourceProvider &&
      !cfg.onlySourceProviders.includes(params.sourceProvider)
    ) {
      return { ok: false, backend: cfg.backend, model, count: 0 };
    }
  }

  const track = trackOf(params.agentId);
  track.controller?.abort();
  const mySeq = ++track.seq;

  if (!params.force && !(await isAgentIdleAndReady(params.paseo, params.agentId))) {
    return { ok: false, backend: cfg.backend, model, count: 0 };
  }

  let convo: Awaited<ReturnType<typeof readConversation>>;
  try {
    convo = await readConversation(params.paseo, params.agentId, params.cwd, cfg);
  } catch (err) {
    logError(`Failed to read timeline for ${params.agentId}`, err);
    return {
      ok: false,
      backend: cfg.backend,
      model,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!convo.transcript.trim()) {
    return { ok: false, backend: cfg.backend, model, count: 0, error: "当前会话暂无可预测内容。" };
  }
  if (!params.force && !convo.hasOlder && convo.userMessageCount < cfg.minUserMessages) {
    return { ok: false, backend: cfg.backend, model, count: 0 };
  }

  const controller = new AbortController();
  const onHookAbort = () => controller.abort();
  params.hookSignal?.addEventListener("abort", onHookAbort, { once: true });
  if (params.hookSignal?.aborted) controller.abort();
  track.controller = controller;

  const startedAt = Date.now();
  let rawText = "";
  let usedBackend = cfg.backend;
  let usedModel = model;

  try {
    const release = await slots.acquire(
      controller.signal,
      GENERATION_TIMEOUT_MS - MIN_RUN_BUDGET_MS,
    );
    if (!release || controller.signal.aborted) {
      release?.();
      return { ok: false, backend: cfg.backend, model, count: 0 };
    }

    const latestCfg = loadConfig();
    const { systemPrompt, userPrompt } = buildPredictionPromptPair({
      transcript: convo.transcript,
      gitSummary: convo.gitSummary,
      lang: convo.lang,
      maxSuggestions: latestCfg.maxSuggestions,
      previousPrompts: params.previousPrompts,
    });

    try {
      const remaining = Math.max(MIN_RUN_BUDGET_MS, GENERATION_TIMEOUT_MS - (Date.now() - startedAt));
      const res = await runBackendText({
        cfg: latestCfg,
        systemPrompt,
        userPrompt,
        temperature: params.previousPrompts && params.previousPrompts.length > 0 ? 0.55 : 0.3,
        timeoutMs: remaining,
        signal: controller.signal,
      });
      rawText = res.text;
      usedBackend = res.backend;
      usedModel = res.model;
    } finally {
      release();
    }
  } catch (err) {
    if (track.controller === controller) track.controller = null;
    if (controller.signal.aborted) {
      return { ok: false, backend: usedBackend, model: usedModel, count: 0 };
    }
    logError(`Prediction failed (${usedBackend}/${usedModel}) for ${params.agentId}`, err);
    return {
      ok: false,
      backend: usedBackend,
      model: usedModel,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    params.hookSignal?.removeEventListener("abort", onHookAbort);
    if (track.controller === controller) track.controller = null;
  }

  if (controller.signal.aborted || track.seq !== mySeq) {
    return { ok: false, backend: usedBackend, model: usedModel, count: 0 };
  }

  const latestCfg = loadConfig();
  const suggestions: PredictionItem[] = parsePredictionsFromModel(rawText, latestCfg.maxSuggestions);
  if (suggestions.length === 0) {
    log(`No usable predictions from ${usedBackend}/${usedModel} for ${params.agentId}`);
    return {
      ok: false,
      backend: usedBackend,
      model: usedModel,
      count: 0,
      error: params.force ? "模型未返回有效预测结果。" : undefined,
    };
  }

  if (!params.force && !(await isAgentIdleAndReady(params.paseo, params.agentId))) {
    return { ok: false, backend: usedBackend, model: usedModel, count: 0 };
  }

  const bundle: PredictionBundle = {
    status: "ready",
    turnId: params.turnId || `manual-${Date.now()}`,
    backend: usedBackend,
    model: usedModel,
    generatedAt: new Date().toISOString(),
    suggestions,
  };

  const agentRef = params.paseo.agents.ref(params.agentId);

  // Always publish to metadata so Ghost Placeholder & Composer Pill stay in sync without timeline clutter.
  await agentRef.setMetadata({ [COMPOSER_METADATA_KEY]: bundle }).catch((err) => {
    logError(`Could not save prediction metadata for ${params.agentId}`, err);
  });

  // Append timeline row only when displayMode is "timeline" or "placeholder" (mobile fallback card).
  if (latestCfg.displayMode === "timeline" || latestCfg.displayMode === "placeholder") {
    const prevRowId = track.liveRowId;
    const rowId = `predictor-${randomUUID()}`;
    track.liveRowId = rowId;
    if (prevRowId) {
      await agentRef.timeline
        .append({
          type: "plugin",
          id: prevRowId,
          kind: PREDICTION_ROW_KIND,
          version: PREDICTION_ROW_VERSION,
          data: { ...bundle, status: "dismissed", suggestions: [] },
        })
        .catch(() => undefined);
    }
    await agentRef.timeline
      .append({
        type: "plugin",
        id: rowId,
        kind: PREDICTION_ROW_KIND,
        version: PREDICTION_ROW_VERSION,
        data: bundle,
      })
      .catch((err) => {
        logError(`Could not append timeline card for ${params.agentId}`, err);
      });
  }

  log(
    `Predicted ${suggestions.length} prompt(s) via ${usedBackend}/${usedModel} for ${params.agentId}: ${JSON.stringify(suggestions[0]?.prompt)}`,
  );

  return {
    ok: true,
    backend: usedBackend,
    model: usedModel,
    count: suggestions.length,
  };
}

export async function optimizeDraftPrompt(params: {
  paseo: PaseoServerApi;
  agentId: string;
  draft: string;
  cwd?: string | null;
}): Promise<{
  ok: boolean;
  optimized: string;
  backend: BackendId;
  model: string;
  error?: string;
}> {
  const cfg = loadConfig();
  const model = activeModelForBackend(cfg);
  const draft = params.draft.trim();
  const lang = detectLanguage(cfg.language, draft, "");

  let recentTranscript = "";
  let gitSummary = "";
  try {
    const convo = await readConversation(params.paseo, params.agentId, params.cwd, cfg);
    recentTranscript = convo.transcript.slice(-2000);
    gitSummary = convo.gitSummary;
  } catch {
    // proceed with draft alone
  }

  const { systemPrompt, userPrompt } = buildOptimizePromptPair({
    draft,
    recentTranscript,
    gitSummary,
    lang,
  });

  const controller = new AbortController();
  try {
    const res = await runBackendText({
      cfg,
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      timeoutMs: GENERATION_TIMEOUT_MS,
      signal: controller.signal,
    });
    const cleaned = res.text
      .trim()
      .replace(/^```(?:\w+)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    if (!cleaned) throw new Error("模型返回为空");
    return { ok: true, optimized: cleaned, backend: res.backend, model: res.model };
  } catch (err) {
    return {
      ok: false,
      optimized: draft,
      backend: cfg.backend,
      model,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function mergeSelectedPrompts(params: {
  paseo: PaseoServerApi;
  agentId: string;
  prompts: readonly string[];
  draft?: string | null;
  cwd?: string | null;
}): Promise<{
  ok: boolean;
  merged: string;
  backend: BackendId;
  model: string;
  error?: string;
}> {
  const cfg = loadConfig();
  const model = activeModelForBackend(cfg);
  const cleanedPrompts = params.prompts.map((p) => p.trim()).filter(Boolean);
  const draft = params.draft?.trim() ?? "";
  const fallback = composeMergedPrompt(cleanedPrompts, draft);

  if (!fallback) {
    return {
      ok: false,
      merged: "",
      backend: cfg.backend,
      model,
      error: "没有可合并的提示词内容。",
    };
  }

  const sampleText = [draft, ...cleanedPrompts].filter(Boolean).join("\n");
  let recentTranscript = "";
  let gitSummary = "";
  let convoAssistant = "";
  try {
    const convo = await readConversation(params.paseo, params.agentId, params.cwd, cfg);
    recentTranscript = convo.transcript.slice(-2000);
    gitSummary = convo.gitSummary;
    convoAssistant = convo.latestAssistantText;
  } catch {
    // proceed with selected prompts + draft alone
  }

  const lang = detectLanguage(cfg.language, sampleText, convoAssistant);
  const { systemPrompt, userPrompt } = buildMergePromptPair({
    prompts: cleanedPrompts,
    draft: draft || undefined,
    recentTranscript,
    gitSummary,
    lang,
  });

  const controller = new AbortController();
  try {
    const res = await runBackendText({
      cfg,
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      timeoutMs: GENERATION_TIMEOUT_MS,
      signal: controller.signal,
    });
    const cleaned = res.text
      .trim()
      .replace(/^```(?:\w+)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    if (!cleaned) throw new Error("模型返回为空");
    return { ok: true, merged: cleaned, backend: res.backend, model: res.model };
  } catch (err) {
    return {
      ok: false,
      merged: fallback,
      backend: cfg.backend,
      model,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function testBackendConnection(overrideBackend?: BackendId): Promise<{
  ok: boolean;
  backend: BackendId;
  model: string;
  latencyMs: number;
  sample?: string;
  error?: string;
}> {
  const cfg = loadConfig();
  const backend = overrideBackend ?? cfg.backend;
  const model = activeModelForBackend(cfg, backend);
  const startedAt = Date.now();
  const controller = new AbortController();

  const { systemPrompt, userPrompt } = buildPredictionPromptPair({
    transcript:
      "User: Add email validation to login.ts.\nAssistant: Done. I added email format validation in src/auth/login.ts and updated the 400 error message. Would you like me to add unit tests for it?",
    gitSummary: "M src/auth/login.ts",
    lang: cfg.language === "en" ? "en" : "zh",
    maxSuggestions: 2,
  });

  try {
    const res = await runBackendText({
      cfg,
      backend,
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      timeoutMs: GENERATION_TIMEOUT_MS,
      signal: controller.signal,
    });
    const parsed = parsePredictionsFromModel(res.text, 2);
    if (parsed.length === 0) {
      throw new Error(`模型返回内容无法解析为建议: ${res.text.slice(0, 120)}`);
    }
    return {
      ok: true,
      backend: res.backend,
      model: res.model,
      latencyMs: Date.now() - startedAt,
      sample: parsed[0]!.prompt,
    };
  } catch (err) {
    return {
      ok: false,
      backend,
      model,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function discoverApiModels(params: {
  backend: ApiBackendId;
  baseUrl?: string;
  apiKey?: string;
}): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const cfg = loadConfig();
  const profile = cfg.apiProfiles[params.backend];
  const baseUrl = params.baseUrl?.trim() || profile.baseUrl;
  const apiKey = params.apiKey?.trim() || resolveApiKeyForProfile(cfg, params.backend, baseUrl);
  try {
    const models = await fetchApiModels(baseUrl, apiKey);
    return { ok: true, models };
  } catch (err) {
    return {
      ok: false,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function disposePredictorEngine(): Promise<void> {
  for (const track of agentTracks.values()) {
    track.controller?.abort();
  }
  agentTracks.clear();
  await disposeAntigravityAcpPool();
}

export { isApiBackend };
