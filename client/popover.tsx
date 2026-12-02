import {
  type PluginButtonContentProps,
  useAgent,
  useComposers,
  useRpc,
} from "@getpaseo/plugin/client";
import { Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import {
  COMPOSER_METADATA_KEY,
  type PredictionItem,
  PredictionBundleSchema,
  type PredictorConfigPublic,
  SESSION_DISABLED_METADATA_KEY,
  generatePredictionsRpc,
  getConfigRpc,
  mergePromptsRpc,
  optimizePromptRpc,
  sendPredictionRpc,
  setSessionEnabledRpc,
} from "../shared/contracts";
import { appendPromptToDraft, composeMergedPrompt } from "../shared/merge";
import { formatTemplate, usePredictorCopy } from "./i18n";
import { PredictorSettingsScreen } from "./settings-screen";
import type { PredictionStore } from "./suggestion-store";
import { isComposerBridgeSupported } from "./web";

export function createPredictorPopover(
  store: PredictionStore,
  onConfigSaved?: (cfg: PredictorConfigPublic) => void,
) {
  return function PredictorComposerPopover(props: PluginButtonContentProps) {
    if (props.context !== "agent") return null;
    return (
      <PredictorPopoverBody
        agentId={props.agentId}
        theme={props.theme}
        host={props.host}
        layout={props.layout}
        close={props.close}
        store={store}
        onConfigSaved={onConfigSaved}
      />
    );
  };
}

function PredictorPopoverBody({
  agentId,
  theme,
  host,
  layout,
  close,
  store,
  onConfigSaved,
}: {
  agentId: string;
  theme: PluginButtonContentProps["theme"];
  host: PluginButtonContentProps["host"];
  layout: PluginButtonContentProps["layout"];
  close(): void;
  store: PredictionStore;
  onConfigSaved?: (cfg: PredictorConfigPublic) => void;
}) {
  const toast = useToast();
  const getConfig = useRpc(getConfigRpc);
  const sendPrediction = useRpc(sendPredictionRpc);
  const regenerate = useRpc(generatePredictionsRpc);
  const optimizePrompt = useRpc(optimizePromptRpc);
  const mergePrompts = useRpc(mergePromptsRpc);
  const setSessionEnabled = useRpc(setSessionEnabledRpc);
  const composers = useComposers({ agentId });

  const configQuery = useQuery({
    queryKey: ["paseo-prompt-predictor", "config"],
    queryFn: () => getConfig({}),
  });
  const { copy } = usePredictorCopy(configQuery.data?.language);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [includeDraft, setIncludeDraft] = useState(true);

  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store]);
  const selectedIds = useSyncExternalStore(subscribe, () => store.getSelectedIds(agentId));
  const previousDraft = useSyncExternalStore(subscribe, () => store.getPreviousDraft(agentId));

  const agentData = useAgent(agentId, (a) => {
    const metadata = a.metadata as Record<string, unknown> | undefined;
    return {
      cwd: a.cwd,
      meta: metadata?.[COMPOSER_METADATA_KEY],
      sessionDisabled: Boolean(metadata?.[SESSION_DISABLED_METADATA_KEY]),
    };
  });

  const sessionDisabled = Boolean(agentData?.sessionDisabled);
  const parsed =
    agentData?.meta && typeof agentData.meta === "object"
      ? PredictionBundleSchema.safeParse(agentData.meta)
      : null;
  const suggestions =
    parsed?.success && parsed.data.status === "ready" ? parsed.data.suggestions : [];
  const turnKey =
    parsed?.success && parsed.data.status === "ready"
      ? `${parsed.data.turnId}:${parsed.data.generatedAt}`
      : "";

  const selectedSuggestions = useMemo(() => {
    if (selectedIds.length === 0 || suggestions.length === 0) return [] as PredictionItem[];
    const byId = new Map(suggestions.map((s) => [s.id, s]));
    const out: PredictionItem[] = [];
    for (const id of selectedIds) {
      const found = byId.get(id);
      if (found) out.push(found);
    }
    return out;
  }, [selectedIds, suggestions]);

  const currentRawDraft = composers[0]?.prompt ?? "";
  const currentDraft = currentRawDraft.trim();

  const rememberDraftBeforeOverwrite = (nextPrompt: string) => {
    if (currentDraft && currentDraft !== nextPrompt.trim()) {
      store.setPreviousDraft(agentId, currentRawDraft);
    }
  };

  const optimizeMutation = useMutation({
    mutationFn: async () => {
      const composer = composers[0];
      const rawDraft = composer?.prompt ?? "";
      const draft = rawDraft.trim();
      if (!draft) throw new Error(copy.emptyDraftError);
      store.setPreviousDraft(agentId, rawDraft);
      const res = await optimizePrompt({
        agentId,
        draft,
        cwd: agentData?.cwd ?? undefined,
      });
      if (!res.ok) throw new Error(res.error || "Optimize failed");
      composer.setPrompt(res.optimized);
      try {
        await composer.focus();
      } catch {}
      return res;
    },
    onSuccess(res) {
      toast.show(formatTemplate(copy.optimizedToast, { model: `${res.backend}/${res.model}` }), {
        variant: "success",
      });
      close();
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const sendMutation = useMutation({
    mutationFn: async (vars: { prompt: string; clearComposer?: boolean }) => {
      store.remove(agentId);
      store.clearSelected(agentId);
      if (vars.clearComposer) {
        composers[0]?.setPrompt("");
        store.setPreviousDraft(agentId, null);
      }
      await sendPrediction({ agentId, prompt: vars.prompt });
    },
    onSuccess() {
      close();
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const aiMergeMutation = useMutation({
    mutationFn: async () => {
      const prompts = selectedSuggestions.map((s) => s.prompt);
      if (prompts.length === 0) throw new Error(copy.emptyDraftError);
      const draftToInclude = includeDraft && currentDraft ? currentRawDraft : undefined;
      const res = await mergePrompts({
        agentId,
        prompts,
        draft: draftToInclude,
        cwd: agentData?.cwd ?? undefined,
      });
      if (!res.ok) throw new Error(res.error || "Merge failed");
      const composer = composers[0];
      if (composer) {
        rememberDraftBeforeOverwrite(res.merged);
        composer.setPrompt(res.merged);
        try {
          await composer.focus({
            selection: { start: res.merged.length, end: res.merged.length },
          });
        } catch {}
      }
      store.clearSelected(agentId);
      return res;
    },
    onSuccess(res) {
      toast.show(formatTemplate(copy.mergedToast, { model: `${res.backend}/${res.model}` }), {
        variant: "success",
      });
      close();
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const regenMutation = useMutation({
    mutationFn: async () => {
      store.setGenerating(agentId, true);
      try {
        return await regenerate({
          agentId,
          cwd: agentData?.cwd ?? undefined,
          previousPrompts: suggestions.map((s) => s.prompt),
        });
      } finally {
        store.setGenerating(agentId, false);
      }
    },
    onSuccess(res) {
      if (!res.ok && res.error) toast.error(res.error);
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const toggleSessionMutation = useMutation({
    mutationFn: (enabled: boolean) => setSessionEnabled({ agentId, enabled }),
    onSuccess(res) {
      if (res.disabled) {
        store.remove(agentId);
        store.clearSelected(agentId);
        toast.show(copy.sessionDisabledToast, { variant: "success" });
      } else {
        toast.show(copy.sessionEnabledToast, { variant: "success" });
      }
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const handleFill = async (prompt: string) => {
    const composer = composers[0];
    if (composer) {
      rememberDraftBeforeOverwrite(prompt);
      composer.setPrompt(prompt);
      try {
        await composer.focus({ selection: { start: 0, end: prompt.length } });
      } catch {}
    }
    close();
  };

  const handleAppend = async (prompt: string) => {
    const composer = composers[0];
    if (!composer) return;
    const next = appendPromptToDraft(composer.prompt, prompt);
    rememberDraftBeforeOverwrite(next);
    composer.setPrompt(next);
    try {
      await composer.focus({ selection: { start: next.length, end: next.length } });
    } catch {}
    toast.show(copy.appendedToast, { variant: "success" });
    close();
  };

  const handleMergeFill = async () => {
    const merged = composeMergedPrompt(
      selectedSuggestions.map((s) => s.prompt),
      includeDraft && currentDraft ? currentRawDraft : null,
    );
    if (!merged) return;
    const composer = composers[0];
    if (composer) {
      rememberDraftBeforeOverwrite(merged);
      composer.setPrompt(merged);
      try {
        await composer.focus({ selection: { start: merged.length, end: merged.length } });
      } catch {}
    }
    store.clearSelected(agentId);
    close();
  };

  const handleMergeSend = () => {
    const withDraft = includeDraft && Boolean(currentDraft);
    const merged = composeMergedPrompt(
      selectedSuggestions.map((s) => s.prompt),
      withDraft ? currentRawDraft : null,
    );
    if (!merged) return;
    sendMutation.mutate({ prompt: merged, clearComposer: withDraft });
  };

  const handleUndo = async () => {
    const composer = composers[0];
    if (composer && previousDraft !== null) {
      composer.setPrompt(previousDraft);
      store.setPreviousDraft(agentId, null);
      try {
        await composer.focus();
      } catch {}
    }
  };

  const handleClear = () => {
    const composer = composers[0];
    if (composer) {
      if (currentDraft) store.setPreviousDraft(agentId, currentRawDraft);
      composer.setPrompt("");
    }
    close();
  };

  const activeBadge = parsed?.success
    ? `${parsed.data.backend} · ${parsed.data.model}`
    : configQuery.data
      ? copy.backendLabels[configQuery.data.backend]
      : "";

  const isBusy = sendMutation.isPending || aiMergeMutation.isPending;

  return (
    <View
      style={{
        width: layout.compact ? 316 : 368,
        padding: 12,
        gap: 10,
        backgroundColor: theme.colors.surface0,
      }}
    >
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingBottom: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 13 }}>
            {copy.popoverTitle}
          </Text>
          {activeBadge ? (
            <Text
              numberOfLines={1}
              style={{ color: theme.colors.foregroundMuted, fontSize: 10.5 }}
            >
              {activeBadge}
            </Text>
          ) : null}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: !sessionDisabled }}
            disabled={toggleSessionMutation.isPending}
            onPress={() => toggleSessionMutation.mutate(sessionDisabled)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              opacity: toggleSessionMutation.isPending ? 0.55 : 1,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {sessionDisabled ? copy.autoOff : copy.autoOn}
            </Text>
            <View
              style={{
                width: 30,
                height: 17,
                borderRadius: 9,
                padding: 2,
                justifyContent: "center",
                alignItems: sessionDisabled ? "flex-start" : "flex-end",
                backgroundColor: sessionDisabled ? theme.colors.surface2 : theme.colors.accent,
                borderWidth: 1,
                borderColor: sessionDisabled ? theme.colors.border : theme.colors.accent,
              }}
            >
              <View
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: 6,
                  backgroundColor: sessionDisabled
                    ? theme.colors.foregroundMuted
                    : theme.colors.accentForeground,
                }}
              />
            </View>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.settingsTitle}
            onPress={() => setSettingsOpen(true)}
            style={{
              width: 26,
              height: 26,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="Settings" size={13} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      {/* Optimize Draft Action */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Pressable
          accessibilityRole="button"
          disabled={!currentDraft || optimizeMutation.isPending}
          onPress={() => optimizeMutation.mutate()}
          style={{
            flex: 1,
            paddingHorizontal: 11,
            paddingVertical: 8,
            borderRadius: 8,
            backgroundColor: currentDraft ? theme.colors.accent : theme.colors.surface1,
            borderWidth: currentDraft ? 0 : 1,
            borderColor: theme.colors.border,
            alignItems: "center",
            opacity: !currentDraft || optimizeMutation.isPending ? 0.6 : 1,
          }}
        >
          <Text
            style={{
              color: currentDraft ? theme.colors.accentForeground : theme.colors.foregroundMuted,
              fontWeight: "600",
              fontSize: 12,
            }}
          >
            {optimizeMutation.isPending
              ? copy.optimizing
              : currentDraft
                ? copy.optimizeDraft
                : copy.optimizePlaceholder}
          </Text>
        </Pressable>

        {previousDraft !== null ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void handleUndo()}
            style={{
              paddingHorizontal: 9,
              paddingVertical: 8,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "600" }}>
              {copy.undo}
            </Text>
          </Pressable>
        ) : null}

        {currentDraft ? (
          <Pressable
            accessibilityRole="button"
            onPress={handleClear}
            style={{
              paddingHorizontal: 9,
              paddingVertical: 8,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>{copy.clear}</Text>
          </Pressable>
        ) : null}
      </View>

      {/* Suggestions list */}
      <View style={{ gap: 6 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
            {copy.suggestionsHeading}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={regenMutation.isPending}
            onPress={() => regenMutation.mutate()}
            style={{
              paddingHorizontal: 6,
              paddingVertical: 2,
              borderRadius: 5,
              opacity: regenMutation.isPending ? 0.5 : 1,
            }}
          >
            <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
              {regenMutation.isPending ? copy.refreshing : copy.refresh}
            </Text>
          </Pressable>
        </View>

        {suggestions.length === 0 ? (
          <View
            style={{
              paddingHorizontal: 12,
              paddingVertical: 14,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
              alignItems: "center",
            }}
          >
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 11.5,
                textAlign: "center",
                lineHeight: 17,
              }}
            >
              {sessionDisabled ? copy.emptyPaused : copy.emptyDefault}
            </Text>
          </View>
        ) : (
          <View style={{ gap: 6 }}>
            {suggestions.map((s) => {
              const selectedIdx = selectedIds.indexOf(s.id);
              const isSelected = selectedIdx !== -1;
              return (
                <View
                  key={s.id}
                  style={{
                    flexDirection: "row",
                    alignItems: "stretch",
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: isSelected ? theme.colors.accent : theme.colors.border,
                    backgroundColor: theme.colors.surface1,
                    overflow: "hidden",
                  }}
                >
                  {/* Multi-select checkbox */}
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityLabel={copy.selectForMerge}
                    accessibilityState={{ checked: isSelected }}
                    onPress={() => {
                      if (turnKey) store.toggleSelected(agentId, s.id, turnKey);
                    }}
                    style={{
                      width: 32,
                      alignItems: "center",
                      justifyContent: "center",
                      borderRightWidth: 1,
                      borderRightColor: theme.colors.border,
                      backgroundColor: isSelected ? theme.colors.surface2 : "transparent",
                    }}
                  >
                    <View
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: 4,
                        borderWidth: 1.5,
                        borderColor: isSelected ? theme.colors.accent : theme.colors.foregroundMuted,
                        backgroundColor: isSelected ? theme.colors.accent : "transparent",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {isSelected ? (
                        <Text
                          style={{
                            color: theme.colors.accentForeground,
                            fontSize: 10,
                            fontWeight: "700",
                            lineHeight: 12,
                          }}
                        >
                          {selectedIdx + 1}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>

                  {/* Click body to fill */}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void handleFill(s.prompt)}
                    style={{ flex: 1, paddingHorizontal: 10, paddingVertical: 8, gap: 3 }}
                  >
                    <Text
                      style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}
                      numberOfLines={1}
                    >
                      {s.label}
                    </Text>
                    <Text
                      style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, lineHeight: 16 }}
                      numberOfLines={2}
                    >
                      {s.prompt}
                    </Text>
                    {s.reason ? (
                      <Text
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: 10.5,
                          opacity: 0.75,
                        }}
                        numberOfLines={1}
                      >
                        {s.reason}
                      </Text>
                    ) : null}
                  </Pressable>

                  {/* Right rail: + Append (top) / ↵ Send (bottom) */}
                  <View
                    style={{
                      width: 34,
                      borderLeftWidth: 1,
                      borderLeftColor: theme.colors.border,
                      backgroundColor: theme.colors.surface2,
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={copy.append}
                      onPress={() => void handleAppend(s.prompt)}
                      style={{
                        flex: 1,
                        alignItems: "center",
                        justifyContent: "center",
                        borderBottomWidth: 1,
                        borderBottomColor: theme.colors.border,
                      }}
                    >
                      <Text
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: 13.5,
                          fontWeight: "700",
                        }}
                      >
                        +
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={copy.send}
                      disabled={isBusy}
                      onPress={() => sendMutation.mutate({ prompt: s.prompt, clearComposer: false })}
                      style={{
                        flex: 1,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: isBusy ? 0.5 : 1,
                      }}
                    >
                      <Text
                        style={{
                          color: theme.colors.foreground,
                          fontSize: 13.5,
                          fontWeight: "700",
                        }}
                      >
                        ↵
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* Multi-select Merge Bar */}
        {selectedSuggestions.length > 0 ? (
          <View
            style={{
              marginTop: 2,
              padding: 9,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: theme.colors.accent,
              backgroundColor: theme.colors.surface2,
              gap: 8,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "700" }}>
                  {formatTemplate(copy.selectedSummary, { count: selectedSuggestions.length })}
                </Text>

                {currentDraft ? (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: includeDraft }}
                    onPress={() => setIncludeDraft((prev) => !prev)}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      paddingHorizontal: 6,
                      paddingVertical: 2,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: includeDraft ? theme.colors.accent : theme.colors.border,
                      backgroundColor: theme.colors.surface1,
                    }}
                  >
                    <Icon
                      name={includeDraft ? "Check" : "Plus"}
                      size={11}
                      color={includeDraft ? theme.colors.accent : theme.colors.foregroundMuted}
                    />
                    <Text
                      style={{
                        color: includeDraft ? theme.colors.foreground : theme.colors.foregroundMuted,
                        fontSize: 10.5,
                        fontWeight: includeDraft ? "600" : "400",
                      }}
                    >
                      {copy.includeDraft}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <Pressable
                accessibilityRole="button"
                onPress={() => store.clearSelected(agentId)}
                style={{ paddingHorizontal: 4, paddingVertical: 2 }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {copy.clearSelection}
                </Text>
              </Pressable>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={handleMergeSend}
                style={{
                  flex: 1,
                  paddingHorizontal: 8,
                  paddingVertical: 7,
                  borderRadius: 7,
                  backgroundColor: theme.colors.accent,
                  alignItems: "center",
                  opacity: isBusy ? 0.55 : 1,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.colors.accentForeground,
                    fontSize: 11.5,
                    fontWeight: "600",
                  }}
                >
                  {sendMutation.isPending ? copy.sending : copy.mergeSend}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => void handleMergeFill()}
                style={{
                  flex: 1,
                  paddingHorizontal: 8,
                  paddingVertical: 7,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface0,
                  alignItems: "center",
                  opacity: isBusy ? 0.55 : 1,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "600" }}
                >
                  {copy.mergeFill}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => aiMergeMutation.mutate()}
                style={{
                  flex: 1,
                  paddingHorizontal: 8,
                  paddingVertical: 7,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: theme.colors.accent,
                  backgroundColor: theme.colors.surface0,
                  alignItems: "center",
                  opacity: isBusy ? 0.55 : 1,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{ color: theme.colors.accent, fontSize: 11.5, fontWeight: "600" }}
                >
                  {aiMergeMutation.isPending ? copy.mergingAi : copy.mergeAi}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {isComposerBridgeSupported && !layout.compact && suggestions.length > 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10.5, opacity: 0.8 }}>
            {suggestions.length > 1
              ? configQuery.data?.acceptWithRightArrow !== false
                ? copy.tabOrArrowCycleHint
                : copy.tabCycleHint
              : configQuery.data?.acceptWithRightArrow !== false
                ? copy.tabOrArrowHint
                : copy.tabHint}
          </Text>
        ) : null}
      </View>

      {settingsOpen ? (
        <Modal
          title={copy.settingsTitle}
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
        >
          <Modal.Content
            scrollable={true}
            contentContainerStyle={{ padding: 0, gap: 0 }}
          >
            <PredictorSettingsScreen
              theme={theme}
              host={host}
              layout={layout}
              onConfigSaved={onConfigSaved}
            />
          </Modal.Content>
        </Modal>
      ) : null}
    </View>
  );
}
