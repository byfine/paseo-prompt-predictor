import type { PluginText } from "@getpaseo/plugin";
import type {
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { resolvePillText } from "./client/i18n";
import { createPredictorPopover } from "./client/popover";
import { createPredictorSettingsScreen } from "./client/settings-screen";
import {
  computePillPresentation,
  createPredictionStore,
} from "./client/suggestion-store";
import { createTimelineCardRenderer } from "./client/timeline-card";
import { startComposerBridge } from "./client/web";
import {
  COMPOSER_METADATA_KEY,
  type DisplayMode,
  type LanguageMode,
  PREDICTION_ROW_KIND,
  PREDICTION_ROW_VERSION,
  PredictionBundleSchema,
  type PredictorConfigPublic,
  SESSION_DISABLED_METADATA_KEY,
  generatePredictionsRpc,
  getConfigRpc,
  optimizePromptRpc,
  setSessionEnabledRpc,
} from "./shared/contracts";

interface ObservedAgent {
  id: string;
  workspaceId?: string | null;
  status?: string | null;
  activeTurn?: unknown;
  pendingPermissions?: unknown[] | null;
  metadata?: Record<string, unknown> | null;
}

function isAgentIdle(agent: ObservedAgent): boolean {
  return (
    agent.status === "idle" &&
    agent.activeTurn == null &&
    !(Array.isArray(agent.pendingPermissions) && agent.pendingPermissions.length > 0)
  );
}

function parseReadyBundle(agent: ObservedAgent) {
  const rawMeta = agent.metadata?.[COMPOSER_METADATA_KEY];
  if (!rawMeta || typeof rawMeta !== "object") return null;
  const parsed = PredictionBundleSchema.safeParse(rawMeta);
  if (!parsed.success || parsed.data.status !== "ready" || parsed.data.suggestions.length === 0) {
    return null;
  }
  return parsed.data;
}

export default function contribute(client: PluginClientContext) {
  const store = createPredictionStore();
  const pillByAgent = new Map<string, PluginButtonRegistration<PluginText>>();
  const pillKeyByAgent = new Map<string, string>();
  const observedByAgent = new Map<string, ObservedAgent>();
  const prefilledKeyByAgent = new Map<string, string>();
  const lastAutoPrefilledByAgent = new Map<string, string>();
  const lifetime = new AbortController();

  let cachedDisplayMode: DisplayMode = "both";
  let cachedAutoPrefill = false;
  let cachedLanguage: LanguageMode = "auto";

  const clearAgentPill = (agentId: string) => {
    pillByAgent.get(agentId)?.remove();
    pillByAgent.delete(agentId);
    pillKeyByAgent.delete(agentId);
  };

  const syncAgentPill = (agent: ObservedAgent) => {
    if (lifetime.signal.aborted) return;
    if (!agent.workspaceId) {
      clearAgentPill(agent.id);
      return;
    }

    const agentId = agent.id;
    const workspaceId = agent.workspaceId;
    const sessionDisabled = Boolean(agent.metadata?.[SESSION_DISABLED_METADATA_KEY]);
    const idle = isAgentIdle(agent);
    const bundle = idle && !sessionDisabled ? parseReadyBundle(agent) : null;
    const suggestionCount = bundle ? bundle.suggestions.length : 0;
    const selectedCount =
      bundle ? store.getSelectedIds(agentId).length : 0;
    const generating = store.isGenerating(agentId);

    const presentation = computePillPresentation({
      displayMode: cachedDisplayMode,
      sessionDisabled,
      generating,
      suggestionCount,
      selectedCount,
    });

    if (!presentation.visible) {
      clearAgentPill(agentId);
      return;
    }

    const stateKey = `${cachedLanguage}:${presentation.kind}:${presentation.count}`;
    const existingPill = pillByAgent.get(agentId);
    if (existingPill) {
      if (pillKeyByAgent.get(agentId) === stateKey) return;
      const { label, title } = resolvePillText(cachedLanguage, presentation);
      existingPill.update({ label, title });
      pillKeyByAgent.set(agentId, stateKey);
      return;
    }

    const { label, title } = resolvePillText(cachedLanguage, presentation);
    const reg = client.addComposerPill({
      id: "prompt-predictor-pill",
      workspaceId,
      agentId,
      button: {
        title,
        icon: "Sparkles",
        label,
        behavior: {
          kind: "popover",
          Content: PopoverContent,
        },
      },
    });
    pillByAgent.set(agentId, reg);
    pillKeyByAgent.set(agentId, stateKey);
  };

  const syncAllPills = () => {
    for (const agent of observedByAgent.values()) {
      syncAgentPill(agent);
    }
  };

  const applyClientConfig = (cfg: PredictorConfigPublic) => {
    cachedDisplayMode = cfg.displayMode;
    cachedAutoPrefill = cfg.autoPrefillComposer;
    cachedLanguage = cfg.language;
    store.setPlaceholderEnabled(
      cfg.displayMode === "both" || cfg.displayMode === "placeholder",
    );
    store.setAcceptWithRightArrow(cfg.acceptWithRightArrow);
    for (const agent of observedByAgent.values()) {
      syncAgent(agent);
    }
  };

  const refreshClientConfig = () => {
    void client
      .rpc(getConfigRpc, {})
      .then((cfg) => {
        applyClientConfig(cfg);
      })
      .catch(() => undefined);
  };
  refreshClientConfig();

  const PopoverContent = createPredictorPopover(store, applyClientConfig);
  const SettingsScreen = createPredictorSettingsScreen(applyClientConfig);
  const TimelineCard = createTimelineCardRenderer(store);

  const syncAgent = (agent: ObservedAgent) => {
    if (lifetime.signal.aborted) return;
    observedByAgent.set(agent.id, agent);
    if (!agent.workspaceId) {
      clearAgentPill(agent.id);
      store.clearAgentState(agent.id);
      return;
    }

    const agentId = agent.id;
    const sessionDisabled = Boolean(agent.metadata?.[SESSION_DISABLED_METADATA_KEY]);
    if (sessionDisabled) {
      store.remove(agentId);
      store.syncTurnSelection(agentId, null);
      lastAutoPrefilledByAgent.delete(agentId);
      syncAgentPill(agent);
      return;
    }

    if (!isAgentIdle(agent)) {
      store.remove(agentId);
      store.syncTurnSelection(agentId, null);
      lastAutoPrefilledByAgent.delete(agentId);
      syncAgentPill(agent);
      return;
    }

    const bundle = parseReadyBundle(agent);
    if (!bundle) {
      store.remove(agentId);
      store.syncTurnSelection(agentId, null);
      lastAutoPrefilledByAgent.delete(agentId);
      syncAgentPill(agent);
      return;
    }

    const candidatePrompts = bundle.suggestions.map((s) => s.prompt);
    const topPrompt = candidatePrompts[0]!;
    const turnKey = `${bundle.turnId}:${bundle.generatedAt}`;

    store.syncTurnSelection(
      agentId,
      turnKey,
      bundle.suggestions.map((s) => s.id),
    );

    // Drive desktop/web Tab ghost placeholder (with Alt+[/] cycling across all candidates)
    if (cachedDisplayMode === "both" || cachedDisplayMode === "placeholder") {
      store.offer(agentId, candidatePrompts, turnKey);
    } else {
      store.remove(agentId);
    }

    // Optional explicit auto-prefill into composer when enabled
    if (cachedAutoPrefill && prefilledKeyByAgent.get(agentId) !== turnKey) {
      const composer = client.composers({ agentId })[0];
      if (composer) {
        const current = composer.prompt.trim();
        const prevAuto = lastAutoPrefilledByAgent.get(agentId)?.trim();
        if (current.length === 0 || (prevAuto && current === prevAuto)) {
          composer.setPrompt(topPrompt);
          lastAutoPrefilledByAgent.set(agentId, topPrompt);
        }
        prefilledKeyByAgent.set(agentId, turnKey);
      }
    }

    syncAgentPill(agent);
  };

  const removeAllPills = () => {
    for (const pill of pillByAgent.values()) pill.remove();
    pillByAgent.clear();
    pillKeyByAgent.clear();
  };

  const unsubscribeStore = store.subscribe(syncAllPills);

  void client.paseo.agents
    .list({ subscribe: {}, signal: lifetime.signal })
    .then(({ subscription }) => {
      subscription.subscribe({
        snapshot: ({ entries }) => {
          removeAllPills();
          observedByAgent.clear();
          for (const { agent } of entries) {
            syncAgent(agent as ObservedAgent);
          }
        },
        update: (message) => {
          if (message.type !== "agent_update") return;
          const update = message.payload;
          if (update.kind === "upsert") {
            syncAgent(update.agent as ObservedAgent);
            return;
          }
          observedByAgent.delete(update.agentId);
          clearAgentPill(update.agentId);
          store.clearAgentState(update.agentId);
          prefilledKeyByAgent.delete(update.agentId);
          lastAutoPrefilledByAgent.delete(update.agentId);
        },
      });
      return undefined;
    })
    .catch(() => undefined);

  const stopBridge = startComposerBridge(store);

  const cleanups = [
    client.addTimelineRenderer({
      kind: PREDICTION_ROW_KIND,
      version: PREDICTION_ROW_VERSION,
      schema: PredictionBundleSchema,
      Component: TimelineCard,
    }),

    client.addSettingsScreen({
      id: "predictor",
      title: "Prompt Predictor",
      icon: "Sparkles",
      Component: SettingsScreen,
    }),

    client.addCommandCenterItem({
      id: "open-prompt-predictor-settings",
      title: "Prompt Predictor: Settings",
      icon: "Sparkles",
      context: "global",
      onSelect({ openSettings }) {
        openSettings("predictor");
      },
    }),

    client.addCommandCenterItem({
      id: "predict-next-prompt-now",
      title: "Prompt Predictor: Predict Next Prompt",
      icon: "Sparkles",
      context: "agent",
      async onSelect({ agent, rpc }) {
        refreshClientConfig();
        store.setGenerating(agent.id, true);
        try {
          await rpc(generatePredictionsRpc, {
            agentId: agent.id,
            cwd: agent.cwd,
          });
        } finally {
          store.setGenerating(agent.id, false);
        }
      },
    }),

    client.addCommandCenterItem({
      id: "toggle-prompt-predictor-session",
      title: "Prompt Predictor: Toggle Auto-Predict for Session",
      icon: "Sparkles",
      context: "agent",
      async onSelect({ agent, rpc }) {
        const disabled = Boolean(
          (agent.metadata as Record<string, unknown> | null | undefined)?.[
            SESSION_DISABLED_METADATA_KEY
          ],
        );
        await rpc(setSessionEnabledRpc, {
          agentId: agent.id,
          enabled: disabled,
        });
      },
    }),

    client.addCommandCenterItem({
      id: "optimize-prompt-draft",
      title: "Prompt Predictor: Optimize Current Input",
      icon: "Sparkles",
      context: "agent",
      async onSelect({ agent, rpc, composers }) {
        const composer = composers({ agentId: agent.id })[0];
        const rawDraft = composer?.prompt ?? "";
        const draft = rawDraft.trim();
        if (!draft) return;
        const res = await rpc(optimizePromptRpc, {
          agentId: agent.id,
          draft,
          cwd: agent.cwd,
        });
        if (res.ok && res.optimized) {
          store.setPreviousDraft(agent.id, rawDraft);
          composer.setPrompt(res.optimized);
          try {
            await composer.focus();
          } catch {}
        }
      },
    }),

    client.addSlashCommand({
      name: "predict",
      description: "Predict follow-up prompts for this conversation",
      argumentHint: "",
      context: "agent",
      async onSubmit({ agent, rpc }) {
        refreshClientConfig();
        store.setGenerating(agent.id, true);
        try {
          await rpc(generatePredictionsRpc, {
            agentId: agent.id,
            cwd: agent.cwd,
          });
        } finally {
          store.setGenerating(agent.id, false);
        }
      },
    }),

    client.addSlashCommand({
      name: "enhance",
      description: "Optimize a rough prompt draft and place it in the composer",
      argumentHint: "<draft>",
      context: "agent",
      async onSubmit({ args, agent, rpc, composers }) {
        const draft = args.trim();
        if (!draft) return;
        const res = await rpc(optimizePromptRpc, {
          agentId: agent.id,
          draft,
          cwd: agent.cwd,
        });
        if (res.ok && res.optimized) {
          const composer = composers({ agentId: agent.id })[0];
          if (composer) {
            if (composer.prompt.trim()) {
              store.setPreviousDraft(agent.id, composer.prompt);
            }
            composer.setPrompt(res.optimized);
            try {
              await composer.focus();
            } catch {}
          }
        }
      },
    }),
  ];

  return () => {
    lifetime.abort();
    unsubscribeStore();
    stopBridge();
    removeAllPills();
    for (const cleanup of cleanups) cleanup();
  };
}
