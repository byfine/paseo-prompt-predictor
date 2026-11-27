import type {
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { createPredictorPopover } from "./client/popover";
import { createPredictorSettingsScreen } from "./client/settings-screen";
import { createPredictionStore } from "./client/suggestion-store";
import { createTimelineCardRenderer } from "./client/timeline-card";
import { startComposerBridge } from "./client/web";
import {
  COMPOSER_METADATA_KEY,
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

export default function contribute(client: PluginClientContext) {
  const store = createPredictionStore();
  const pillByAgent = new Map<string, PluginButtonRegistration>();
  const observedByAgent = new Map<string, ObservedAgent>();
  const prefilledKeyByAgent = new Map<string, string>();
  const lastAutoPrefilledByAgent = new Map<string, string>();
  const lifetime = new AbortController();

  let cachedDisplayMode: string = "both";
  let cachedAutoPrefill = false;

  const applyClientConfig = (cfg: PredictorConfigPublic) => {
    cachedDisplayMode = cfg.displayMode;
    cachedAutoPrefill = cfg.autoPrefillComposer;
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

  const clearAgentPill = (agentId: string) => {
    pillByAgent.get(agentId)?.remove();
    pillByAgent.delete(agentId);
  };

  const syncAgent = (agent: ObservedAgent) => {
    if (lifetime.signal.aborted) return;
    observedByAgent.set(agent.id, agent);
    if (!agent.workspaceId) {
      clearAgentPill(agent.id);
      store.remove(agent.id);
      return;
    }

    const agentId = agent.id;
    const workspaceId = agent.workspaceId;

    // Keep one compact "✨ 预测" / "✨ Predict" pill on active agents unless in timeline-only mode
    if (!pillByAgent.has(agentId)) {
      const reg = client.addComposerPill({
        id: "prompt-predictor-pill",
        workspaceId,
        agentId,
        button: {
          title: "Prompt Predictor",
          icon: "Sparkles",
          label: "Predict",
          behavior: {
            kind: "popover",
            Content: PopoverContent,
          },
        },
      });
      pillByAgent.set(agentId, reg);
    }

    if (Boolean(agent.metadata?.[SESSION_DISABLED_METADATA_KEY])) {
      store.remove(agentId);
      lastAutoPrefilledByAgent.delete(agentId);
      return;
    }

    const isIdle =
      agent.status === "idle" &&
      agent.activeTurn == null &&
      !(Array.isArray(agent.pendingPermissions) && agent.pendingPermissions.length > 0);
    if (!isIdle) {
      store.remove(agentId);
      lastAutoPrefilledByAgent.delete(agentId);
      return;
    }

    const rawMeta = agent.metadata?.[COMPOSER_METADATA_KEY];
    if (!rawMeta || typeof rawMeta !== "object") {
      store.remove(agentId);
      lastAutoPrefilledByAgent.delete(agentId);
      return;
    }

    const parsed = PredictionBundleSchema.safeParse(rawMeta);
    if (!parsed.success || parsed.data.status !== "ready" || parsed.data.suggestions.length === 0) {
      store.remove(agentId);
      return;
    }

    const topPrompt = parsed.data.suggestions[0]!.prompt;
    const turnKey = `${parsed.data.turnId}:${parsed.data.generatedAt}`;

    // Drive desktop/web Tab ghost placeholder
    if (cachedDisplayMode === "both" || cachedDisplayMode === "placeholder") {
      store.offer(agentId, topPrompt, turnKey);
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
  };

  const removeAllPills = () => {
    for (const pill of pillByAgent.values()) pill.remove();
    pillByAgent.clear();
  };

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
          store.remove(update.agentId);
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
        await rpc(generatePredictionsRpc, {
          agentId: agent.id,
          cwd: agent.cwd,
        });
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
        const draft = composer?.prompt?.trim() ?? "";
        if (!draft) return;
        const res = await rpc(optimizePromptRpc, {
          agentId: agent.id,
          draft,
          cwd: agent.cwd,
        });
        if (res.ok && res.optimized) {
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
        await rpc(generatePredictionsRpc, {
          agentId: agent.id,
          cwd: agent.cwd,
        });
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
    stopBridge();
    removeAllPills();
    for (const cleanup of cleanups) cleanup();
  };
}
