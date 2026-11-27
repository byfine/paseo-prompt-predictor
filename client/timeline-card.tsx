import {
  type PluginTimelineItemProps,
  useAgent,
  useComposers,
  useRpc,
} from "@getpaseo/plugin/client";
import { Icon, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ComponentType, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type PredictionBundle,
  generatePredictionsRpc,
  getConfigRpc,
  sendPredictionRpc,
} from "../shared/contracts";
import { usePredictorCopy } from "./i18n";
import type { PredictionStore } from "./suggestion-store";
import { isComposerBridgeSupported } from "./web";

export function createTimelineCardRenderer(
  store: PredictionStore,
): ComponentType<PluginTimelineItemProps<PredictionBundle>> {
  return function PredictionTimelineCard({ agentId, item, theme, layout }) {
    const toast = useToast();
    const getConfig = useRpc(getConfigRpc);
    const sendPrediction = useRpc(sendPredictionRpc);
    const regenerate = useRpc(generatePredictionsRpc);
    const composers = useComposers({ agentId });
    const agentInfo = useAgent(agentId, (a) => ({ cwd: a.cwd }));

    const configQuery = useQuery({
      queryKey: ["paseo-prompt-predictor", "config"],
      queryFn: () => getConfig({}),
    });
    const { copy } = usePredictorCopy(configQuery.data?.language);

    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [sentId, setSentId] = useState<string | null>(null);

    useEffect(() => {
      store.setCompact(layout.compact);
    }, [layout.compact]);

    const subscribe = useCallback((listener: () => void) => store.subscribe(listener), []);
    const liveEntry = useSyncExternalStore(subscribe, () => store.get(agentId));

    const sendMutation = useMutation({
      mutationFn: async (vars: { id: string; prompt: string }) => {
        await sendPrediction({ agentId, prompt: vars.prompt });
        store.remove(agentId);
        return vars.id;
      },
      onSuccess(id) {
        setSentId(id);
      },
      onError(err) {
        toast.error(err instanceof Error ? err.message : String(err));
      },
    });

    const regenMutation = useMutation({
      mutationFn: () =>
        regenerate({
          agentId,
          cwd: agentInfo?.cwd ?? undefined,
          previousPrompts: item.data.suggestions.map((s) => s.prompt),
        }),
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
      composer.setPrompt(prompt);
      store.remove(agentId);
      try {
        await composer.focus();
      } catch {}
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
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
            <Icon name="Sparkles" size={13} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 12 }}>
              {copy.popoverTitle}
            </Text>
            <View
              style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 5,
                backgroundColor: theme.colors.surface2,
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

        <View style={{ gap: 6 }}>
          {item.data.suggestions.map((s) => {
            const isSent = sentId === s.id;
            const isCopied = copiedId === s.id;
            return (
              <View
                key={s.id}
                style={{
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: isSent ? theme.colors.accent : theme.colors.border,
                  backgroundColor: theme.colors.surface0,
                  padding: 9,
                  gap: 6,
                }}
              >
                <View style={{ gap: 2 }}>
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

                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={sendMutation.isPending}
                    onPress={() => sendMutation.mutate({ id: s.id, prompt: s.prompt })}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 7,
                      backgroundColor: theme.colors.accent,
                      opacity: sendMutation.isPending ? 0.6 : 1,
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
      </View>
    );
  };
}
