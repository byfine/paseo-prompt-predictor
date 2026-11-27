import {
  type PluginButtonContentProps,
  useAgent,
  useComposers,
  useRpc,
} from "@getpaseo/plugin/client";
import { Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  COMPOSER_METADATA_KEY,
  PredictionBundleSchema,
  type PredictorConfigPublic,
  SESSION_DISABLED_METADATA_KEY,
  generatePredictionsRpc,
  getConfigRpc,
  optimizePromptRpc,
  sendPredictionRpc,
  setSessionEnabledRpc,
} from "../shared/contracts";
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
  const setSessionEnabled = useRpc(setSessionEnabledRpc);
  const composers = useComposers({ agentId });

  const configQuery = useQuery({
    queryKey: ["paseo-prompt-predictor", "config"],
    queryFn: () => getConfig({}),
  });
  const { copy } = usePredictorCopy(configQuery.data?.language);

  const [previousDraft, setPreviousDraft] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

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

  const currentDraft = composers[0]?.prompt?.trim() ?? "";

  const optimizeMutation = useMutation({
    mutationFn: async () => {
      const composer = composers[0];
      const draft = composer?.prompt?.trim() ?? "";
      if (!draft) throw new Error(copy.emptyDraftError);
      setPreviousDraft(draft);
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
    mutationFn: async (prompt: string) => {
      store.remove(agentId);
      await sendPrediction({ agentId, prompt });
    },
    onSuccess() {
      close();
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const regenMutation = useMutation({
    mutationFn: () =>
      regenerate({
        agentId,
        cwd: agentData?.cwd ?? undefined,
        previousPrompts: suggestions.map((s) => s.prompt),
      }),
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
      composer.setPrompt(prompt);
      try {
        await composer.focus({ selection: { start: 0, end: prompt.length } });
      } catch {}
    }
    close();
  };

  const handleUndo = async () => {
    const composer = composers[0];
    if (composer && previousDraft !== null) {
      composer.setPrompt(previousDraft);
      setPreviousDraft(null);
      try {
        await composer.focus();
      } catch {}
    }
  };

  const handleClear = () => {
    const composer = composers[0];
    if (composer) composer.setPrompt("");
    close();
  };

  const activeBadge = parsed?.success
    ? `${parsed.data.backend} · ${parsed.data.model}`
    : configQuery.data
      ? copy.backendLabels[configQuery.data.backend]
      : "";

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
            {suggestions.map((s) => (
              <View
                key={s.id}
                style={{
                  flexDirection: "row",
                  alignItems: "stretch",
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                  overflow: "hidden",
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void handleFill(s.prompt)}
                  style={{ flex: 1, paddingHorizontal: 11, paddingVertical: 9, gap: 3 }}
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

                <Pressable
                  accessibilityRole="button"
                  disabled={sendMutation.isPending}
                  onPress={() => sendMutation.mutate(s.prompt)}
                  style={{
                    width: 36,
                    alignItems: "center",
                    justifyContent: "center",
                    borderLeftWidth: 1,
                    borderLeftColor: theme.colors.border,
                    backgroundColor: theme.colors.surface2,
                    opacity: sendMutation.isPending ? 0.5 : 1,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "700" }}>
                    ↵
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {isComposerBridgeSupported && !layout.compact && suggestions.length > 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10.5, opacity: 0.8 }}>
            {configQuery.data?.acceptWithRightArrow !== false ? copy.tabOrArrowHint : copy.tabHint}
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
