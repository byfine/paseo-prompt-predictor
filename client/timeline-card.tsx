import {
  type PluginTimelineItemProps,
  useAgent,
  useComposers,
  useRpc,
} from "@getpaseo/plugin/client";
import { Icon, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type ComponentType,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Pressable, Text, View } from "react-native";
import {
  type PredictionBundle,
  type PredictionItem,
  type TimelineStyle,
  generatePredictionsRpc,
  getConfigRpc,
  mergePromptsRpc,
  saveConfigRpc,
  sendPredictionRpc,
} from "../shared/contracts";
import { appendPromptToDraft, composeMergedPrompt } from "../shared/merge";
import { formatTemplate, usePredictorCopy } from "./i18n";
import type { PredictionStore } from "./suggestion-store";
import { isComposerBridgeSupported } from "./web";

export function createTimelineCardRenderer(
  store: PredictionStore,
): ComponentType<PluginTimelineItemProps<PredictionBundle>> {
  return function PredictionTimelineCard({ agentId, item, theme, layout }) {
    const toast = useToast();
    const queryClient = useQueryClient();
    const getConfig = useRpc(getConfigRpc);
    const saveConfig = useRpc(saveConfigRpc);
    const sendPrediction = useRpc(sendPredictionRpc);
    const regenerate = useRpc(generatePredictionsRpc);
    const mergePrompts = useRpc(mergePromptsRpc);
    const composers = useComposers({ agentId });
    const agentInfo = useAgent(agentId, (a) => ({ cwd: a.cwd }));

    const configQuery = useQuery({
      queryKey: ["paseo-prompt-predictor", "config"],
      queryFn: () => getConfig({}),
    });
    const { copy } = usePredictorCopy(configQuery.data?.language);

    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [sentId, setSentId] = useState<string | null>(null);
    const [includeDraft, setIncludeDraft] = useState(true);
    const [styleOverride, setStyleOverride] = useState<TimelineStyle | null>(null);

    const timelineStyle: TimelineStyle =
      styleOverride ?? configQuery.data?.timelineStyle ?? "chips";

    useEffect(() => {
      store.setCompact(layout.compact);
    }, [layout.compact]);

    const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store]);
    const liveEntry = useSyncExternalStore(subscribe, () => store.get(agentId));
    const selectedIds = useSyncExternalStore(subscribe, () => store.getSelectedIds(agentId));

    const turnKey = `${item.data.turnId}:${item.data.generatedAt}`;
    const selectedSuggestions = useMemo(() => {
      if (selectedIds.length === 0 || item.data.suggestions.length === 0) {
        return [] as PredictionItem[];
      }
      const byId = new Map(item.data.suggestions.map((s) => [s.id, s]));
      const out: PredictionItem[] = [];
      for (const id of selectedIds) {
        const found = byId.get(id);
        if (found) out.push(found);
      }
      return out;
    }, [selectedIds, item.data.suggestions]);

    const currentRawDraft = composers[0]?.prompt ?? "";
    const currentDraft = currentRawDraft.trim();

    const mergedPreview = useMemo(() => {
      if (selectedSuggestions.length === 0) return "";
      return composeMergedPrompt(
        selectedSuggestions.map((s) => s.prompt),
        includeDraft && currentDraft ? currentRawDraft : null,
      );
    }, [selectedSuggestions, includeDraft, currentDraft, currentRawDraft]);

    const rememberDraftBeforeOverwrite = (nextPrompt: string) => {
      if (currentDraft && currentDraft !== nextPrompt.trim()) {
        store.setPreviousDraft(agentId, currentRawDraft);
      }
    };

    const styleMutation = useMutation({
      mutationFn: (nextStyle: TimelineStyle) => saveConfig({ timelineStyle: nextStyle }),
      onSuccess() {
        void queryClient.invalidateQueries({ queryKey: ["paseo-prompt-predictor", "config"] });
      },
    });

    const handleToggleStyle = () => {
      const next: TimelineStyle = timelineStyle === "chips" ? "cards" : "chips";
      setStyleOverride(next);
      styleMutation.mutate(next);
    };

    const sendMutation = useMutation({
      mutationFn: async (vars: { id: string; prompt: string; clearComposer?: boolean }) => {
        store.clearSelected(agentId);
        store.remove(agentId);
        if (vars.clearComposer) {
          composers[0]?.setPrompt("");
          store.setPreviousDraft(agentId, null);
        }
        await sendPrediction({ agentId, prompt: vars.prompt });
        return vars.id;
      },
      onSuccess(id) {
        setSentId(id);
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
          cwd: agentInfo?.cwd ?? undefined,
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
            cwd: agentInfo?.cwd ?? undefined,
            previousPrompts: item.data.suggestions.map((s) => s.prompt),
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

    if (item.data.status === "dismissed" || item.data.suggestions.length === 0) {
      return null;
    }

    // In placeholder-only mode on desktop where the ghost placeholder succeeded, keep the timeline clean.
    const displayMode = configQuery.data?.displayMode ?? "both";
    if (
      displayMode === "placeholder" &&
      isComposerBridgeSupported &&
      !layout.compact &&
      liveEntry?.composer === "shown"
    ) {
      return null;
    }

    const handleFill = async (prompt: string) => {
      const composer = composers[0];
      if (!composer) return;
      rememberDraftBeforeOverwrite(prompt);
      composer.setPrompt(prompt);
      try {
        await composer.focus();
      } catch {}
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
    };

    const handleMergeFill = async () => {
      if (!mergedPreview) return;
      const composer = composers[0];
      if (composer) {
        rememberDraftBeforeOverwrite(mergedPreview);
        composer.setPrompt(mergedPreview);
        try {
          await composer.focus({
            selection: { start: mergedPreview.length, end: mergedPreview.length },
          });
        } catch {}
      }
      store.clearSelected(agentId);
    };

    const handleMergeSend = () => {
      if (!mergedPreview) return;
      const withDraft = includeDraft && Boolean(currentDraft);
      sendMutation.mutate({ id: "merged", prompt: mergedPreview, clearComposer: withDraft });
    };

    const handleCopy = async (id: string, prompt: string) => {
      try {
        await copyText(prompt);
        setCopiedId(id);
        setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    };

    const isBusy = sendMutation.isPending || aiMergeMutation.isPending;

    return (
      <View
        style={{
          padding: layout.compact ? 10 : 12,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          gap: 8,
        }}
      >
        {/* Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
            <Icon name="Sparkles" size={13} color={theme.colors.accent} />
            <Text
              numberOfLines={1}
              style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 12 }}
            >
              {copy.popoverTitle}
            </Text>
            <View
              style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 5,
                backgroundColor: theme.colors.surface2,
                flexShrink: 1,
              }}
            >
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}
              >
                {item.data.backend} · {item.data.model}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Pressable
              accessibilityRole="button"
              onPress={handleToggleStyle}
              style={{
                paddingHorizontal: 7,
                paddingVertical: 3,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10.5, fontWeight: "600" }}>
                {timelineStyle === "chips" ? copy.timelineCards : copy.timelineChips}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              disabled={regenMutation.isPending}
              onPress={() => regenMutation.mutate()}
              style={{
                paddingHorizontal: 7,
                paddingVertical: 3,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
                opacity: regenMutation.isPending ? 0.5 : 1,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                {regenMutation.isPending ? "…" : "↻"}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Suggestions: Compact Chips vs Detailed Cards */}
        {timelineStyle === "chips" ? (
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {item.data.suggestions.map((s) => {
                const isSent = sentId === s.id;
                const selectedIdx = selectedIds.indexOf(s.id);
                const isSelected = selectedIdx !== -1;
                return (
                  <View
                    key={s.id}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: isSent || isSelected ? theme.colors.accent : theme.colors.border,
                      backgroundColor: isSelected ? theme.colors.surface2 : theme.colors.surface0,
                      overflow: "hidden",
                      maxWidth: "100%",
                    }}
                  >
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityLabel={copy.selectForMerge}
                      accessibilityState={{ checked: isSelected }}
                      onPress={() => store.toggleSelected(agentId, s.id, turnKey)}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 5,
                        paddingLeft: isSelected ? 7 : 10,
                        paddingRight: 8,
                        paddingVertical: 5,
                        flexShrink: 1,
                      }}
                    >
                      {isSelected ? (
                        <View
                          style={{
                            width: 15,
                            height: 15,
                            borderRadius: 8,
                            backgroundColor: theme.colors.accent,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Text
                            style={{
                              color: theme.colors.accentForeground,
                              fontSize: 9.5,
                              fontWeight: "700",
                              lineHeight: 11,
                            }}
                          >
                            {selectedIdx + 1}
                          </Text>
                        </View>
                      ) : null}
                      <Text
                        numberOfLines={1}
                        style={{
                          color: theme.colors.foreground,
                          fontSize: 12,
                          fontWeight: isSelected ? "600" : "500",
                          flexShrink: 1,
                        }}
                      >
                        {s.label}
                      </Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={copy.send}
                      disabled={isBusy}
                      onPress={() => sendMutation.mutate({ id: s.id, prompt: s.prompt })}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderLeftWidth: 1,
                        borderLeftColor: theme.colors.border,
                        backgroundColor: theme.colors.surface2,
                        opacity: isBusy ? 0.5 : 1,
                      }}
                    >
                      <Text
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: 11.5,
                          fontWeight: "700",
                        }}
                      >
                        ↵
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>

            {selectedSuggestions.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10.5, opacity: 0.75 }}>
                {copy.chipHint}
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={{ gap: 6 }}>
            {item.data.suggestions.map((s) => {
              const isSent = sentId === s.id;
              const isCopied = copiedId === s.id;
              const selectedIdx = selectedIds.indexOf(s.id);
              const isSelected = selectedIdx !== -1;
              return (
                <View
                  key={s.id}
                  style={{
                    borderRadius: 9,
                    borderWidth: 1,
                    borderColor: isSent || isSelected ? theme.colors.accent : theme.colors.border,
                    backgroundColor: theme.colors.surface0,
                    padding: 9,
                    gap: 6,
                  }}
                >
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityLabel={copy.selectForMerge}
                    accessibilityState={{ checked: isSelected }}
                    onPress={() => store.toggleSelected(agentId, s.id, turnKey)}
                    style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}
                  >
                    <View
                      style={{
                        width: 16,
                        height: 16,
                        marginTop: 2,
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

                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}
                        numberOfLines={1}
                      >
                        {s.label}
                      </Text>
                      <Text
                        style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}
                        numberOfLines={3}
                      >
                        {s.prompt}
                      </Text>
                    </View>
                  </Pressable>

                  <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={isBusy}
                      onPress={() => sendMutation.mutate({ id: s.id, prompt: s.prompt })}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 7,
                        backgroundColor: theme.colors.accent,
                        opacity: isBusy ? 0.6 : 1,
                      }}
                    >
                      <Text
                        style={{
                          color: theme.colors.accentForeground,
                          fontSize: 11.5,
                          fontWeight: "600",
                        }}
                      >
                        {sendMutation.isPending ? copy.sending : copy.send}
                      </Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void handleFill(s.prompt)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 7,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                      }}
                    >
                      <Text style={{ color: theme.colors.foreground, fontSize: 11.5 }}>
                        {copy.fill}
                      </Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void handleAppend(s.prompt)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 7,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                      }}
                    >
                      <Text style={{ color: theme.colors.foreground, fontSize: 11.5 }}>
                        + {copy.append}
                      </Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void handleCopy(s.id, s.prompt)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 7,
                        borderWidth: 1,
                        borderColor: isCopied ? theme.colors.statusSuccess : theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                      }}
                    >
                      <Text
                        style={{
                          color: isCopied ? theme.colors.statusSuccess : theme.colors.foregroundMuted,
                          fontSize: 11.5,
                        }}
                      >
                        {isCopied ? copy.copied : copy.copy}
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
              padding: 9,
              borderRadius: 9,
              borderWidth: 1,
              borderColor: theme.colors.accent,
              backgroundColor: theme.colors.surface0,
              gap: 7,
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

            {timelineStyle === "chips" && mergedPreview ? (
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text
                  numberOfLines={3}
                  style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, lineHeight: 16 }}
                >
                  {mergedPreview}
                </Text>
              </View>
            ) : null}

            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={handleMergeSend}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 7,
                  backgroundColor: theme.colors.accent,
                  opacity: isBusy ? 0.55 : 1,
                }}
              >
                <Text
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
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                  opacity: isBusy ? 0.55 : 1,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "600" }}>
                  {copy.mergeFill}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => aiMergeMutation.mutate()}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: theme.colors.accent,
                  backgroundColor: theme.colors.surface1,
                  opacity: isBusy ? 0.55 : 1,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 11.5, fontWeight: "600" }}>
                  {aiMergeMutation.isPending ? copy.mergingAi : copy.mergeAi}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    );
  };
}
