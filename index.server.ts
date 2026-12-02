import type { PluginServerContext } from "@getpaseo/plugin/server";
import { setFlagsFromString } from "node:v8";
import { loadConfig, saveConfigUpdate, toPublicConfig } from "./server/config";
import {
  clearAgentPredictions,
  discoverApiModels,
  disposePredictorEngine,
  generatePredictions,
  isSessionDisabled,
  mergeSelectedPrompts,
  optimizeDraftPrompt,
  setSessionAutoEnabled,
  testBackendConnection,
} from "./server/engine";
import {
  generatePredictionsRpc,
  getConfigRpc,
  listApiModelsRpc,
  mergePromptsRpc,
  optimizePromptRpc,
  saveConfigRpc,
  sendPredictionRpc,
  setSessionEnabledRpc,
  testBackendRpc,
} from "./shared/contracts";

// Keep daemon subprocess memory bounded on Node 24+ (same safeguard as prompt-suggestions).
setFlagsFromString("--no-maglev");

export default function contribute(server: PluginServerContext) {
  const processedTurns = new Set<string>();

  const removers = [
    server.addHook("agent.turn.before", async ({ agent }, { paseo }) => {
      if (isSessionDisabled(agent)) return;
      await clearAgentPredictions(paseo, agent.id);
    }),

    server.addHook("agent.turn.after", async ({ agent, turnId, outcome }, { paseo, signal }) => {
      if (isSessionDisabled(agent)) return;
      if (outcome.kind !== "completed") return;

      const dedupKey = `${agent.id}:${turnId ?? "latest"}`;
      if (turnId && processedTurns.has(dedupKey)) return;
      if (turnId) {
        processedTurns.add(dedupKey);
        if (processedTurns.size > 300) {
          const first = processedTurns.values().next().value;
          if (first) processedTurns.delete(first);
        }
      }

      try {
        await generatePredictions({
          paseo,
          agentId: agent.id,
          turnId,
          cwd: agent.cwd,
          sourceProvider: agent.provider,
          parentAgentId: agent.parentAgentId,
          isBackground: agent.background,
          hookSignal: signal,
        });
      } catch {
        // Background prediction failures must never interrupt the user's turn.
      }
    }),

    server.addHook("agent.close.after", async ({ agent }, { paseo }) => {
      await clearAgentPredictions(paseo, agent.id);
    }),

    server.addHook("agent.archive.after", async ({ agent }, { paseo }) => {
      await clearAgentPredictions(paseo, agent.id);
    }),
  ];

  server.handle(getConfigRpc, async () => toPublicConfig(loadConfig()));
  server.handle(saveConfigRpc, async (input) => saveConfigUpdate(input));
  server.handle(testBackendRpc, async (input) => testBackendConnection(input.backend));
  server.handle(listApiModelsRpc, async (input) => discoverApiModels(input));

  server.handle(generatePredictionsRpc, async (input, { paseo }) =>
    generatePredictions({
      paseo,
      agentId: input.agentId,
      turnId: input.turnId,
      cwd: input.cwd,
      previousPrompts: input.previousPrompts,
      force: true,
    }),
  );

  server.handle(sendPredictionRpc, async (input, { paseo }) => {
    await clearAgentPredictions(paseo, input.agentId);
    await paseo.agents.ref(input.agentId).send(input.prompt);
    return { ok: true };
  });

  server.handle(setSessionEnabledRpc, async (input, { paseo }) =>
    setSessionAutoEnabled(paseo, input.agentId, input.enabled),
  );

  server.handle(optimizePromptRpc, async (input, { paseo }) =>
    optimizeDraftPrompt({
      paseo,
      agentId: input.agentId,
      draft: input.draft,
      cwd: input.cwd,
    }),
  );

  server.handle(mergePromptsRpc, async (input, { paseo }) =>
    mergeSelectedPrompts({
      paseo,
      agentId: input.agentId,
      prompts: input.prompts,
      draft: input.draft,
      cwd: input.cwd,
    }),
  );

  return async () => {
    for (const remove of removers) remove();
    await disposePredictorEngine();
  };
}
