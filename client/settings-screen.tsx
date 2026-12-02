import {
  type PluginSurfaceProps,
  usePaseo,
  useRpc,
} from "@getpaseo/plugin/client";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  API_BACKEND_DEFAULTS,
  type ApiProtocol,
  type BackendId,
  type DisplayMode,
  type LanguageMode,
  type PredictorConfigPublic,
  type TimelineStyle,
  type TriggerMode,
  getConfigRpc,
  isApiBackend,
  listApiModelsRpc,
  saveConfigRpc,
  testBackendRpc,
} from "../shared/contracts";
import { formatTemplate, usePredictorCopy } from "./i18n";

const CLI_BACKENDS: BackendId[] = ["antigravity-acp", "codex", "claude"];
const API_BACKENDS: BackendId[] = ["deepseek", "xiaomi-mimo", "command-code", "custom-api"];

const DEFAULT_ANTIGRAVITY_MODELS = [
  "gemini-3.8-flash",
  "gemini-4-neon",
  "gemini-4-carbon",
  "gemini-4-argon",
  "claude-sonnet-5-5",
];

const DEFAULT_CODEX_MODELS = [
  "gpt-6-luna",
  "gpt-6.2-sol",
  "gpt-6.1-sol",
  "gpt-5.6-luna",
];

const DEFAULT_CLAUDE_MODELS = [
  { label: "Latest Haiku (Fast · Default)", value: "haiku" },
  { label: "Latest Sonnet", value: "sonnet" },
  { label: "Latest Opus", value: "opus" },
];

function useProviderModels(providerIds: string[]): Array<{ label: string; value: string }> {
  const paseo = usePaseo();
  const [models, setModels] = useState<Array<{ label: string; value: string }>>([]);
  const key = providerIds.join(",");

  useEffect(() => {
    let active = true;
    void (async () => {
      for (const pid of providerIds) {
        try {
          const res = await paseo.providers.listModels(pid);
          const list = (res.models ?? []).filter(
            (m) => m.isSelectable !== false && !m.id.endsWith("[1m]"),
          );
          if (list.length > 0 && active) {
            setModels(list.map((m) => ({ label: `${m.label} (${m.id})`, value: m.id })));
            return;
          }
        } catch {
          // try next fallback provider id
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [paseo, key]);

  return models;
}

export interface PredictorSettingsScreenProps extends PluginSurfaceProps {
  onConfigSaved?: (cfg: PredictorConfigPublic) => void;
}

export function createPredictorSettingsScreen(
  onConfigSaved?: (cfg: PredictorConfigPublic) => void,
) {
  return function BoundPredictorSettingsScreen(props: PluginSurfaceProps) {
    return <PredictorSettingsScreen {...props} onConfigSaved={onConfigSaved} />;
  };
}

export function PredictorSettingsScreen({
  theme,
  layout,
  onConfigSaved,
}: PredictorSettingsScreenProps) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const getConfig = useRpc(getConfigRpc);
  const saveConfig = useRpc(saveConfigRpc);
  const testBackend = useRpc(testBackendRpc);
  const listApiModels = useRpc(listApiModelsRpc);

  const configQuery = useQuery({
    queryKey: ["paseo-prompt-predictor", "config"],
    queryFn: () => getConfig({}),
  });

  const [enabled, setEnabled] = useState(true);
  const [triggerMode, setTriggerMode] = useState<TriggerMode>("auto");
  const [backend, setBackend] = useState<BackendId>("claude");
  const [displayMode, setDisplayMode] = useState<DisplayMode>("both");
  const [timelineStyle, setTimelineStyle] = useState<TimelineStyle>("chips");
  const [maxSuggestions, setMaxSuggestions] = useState(3);
  const [language, setLanguage] = useState<LanguageMode>("auto");
  const [skipBackgroundAgents, setSkipBackgroundAgents] = useState(true);
  const [autoPrefillComposer, setAutoPrefillComposer] = useState(false);
  const [acceptWithRightArrow, setAcceptWithRightArrow] = useState(true);

  // CLI provider configs
  const [antigravityModel, setAntigravityModel] = useState("gemini-3.8-flash");
  const [antigravityThinking, setAntigravityThinking] = useState("low");
  const [codexModel, setCodexModel] = useState("gpt-6-luna");
  const [codexReasoningEffort, setCodexReasoningEffort] = useState("low");
  const [claudeModel, setClaudeModel] = useState("haiku");

  // Active API profile draft fields
  const [apiBaseUrl, setApiBaseUrl] = useState(API_BACKEND_DEFAULTS.deepseek.baseUrl);
  const [apiProtocol, setApiProtocol] = useState<ApiProtocol>("openai");
  const [apiModel, setApiModel] = useState(API_BACKEND_DEFAULTS.deepseek.model);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [useLocalCcAuth, setUseLocalCcAuth] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);

  const { copy, isZh } = usePredictorCopy(language);

  const liveAgyModels = useProviderModels(["better-paseo-antigravity", "antigravity"]);
  const liveCodexModels = useProviderModels(["codex"]);
  const liveClaudeModels = useProviderModels(["claude"]);

  useEffect(() => {
    const d = configQuery.data;
    if (!d) return;
    setEnabled(d.enabled);
    setTriggerMode(d.triggerMode);
    setBackend(d.backend);
    setDisplayMode(d.displayMode);
    setTimelineStyle(d.timelineStyle);
    setMaxSuggestions(d.maxSuggestions);
    setLanguage(d.language);
    setSkipBackgroundAgents(d.skipBackgroundAgents);
    setAutoPrefillComposer(d.autoPrefillComposer);
    setAcceptWithRightArrow(d.acceptWithRightArrow);
    setAntigravityModel(d.antigravityModel);
    setAntigravityThinking(d.antigravityThinking);
    setCodexModel(d.codexModel);
    setCodexReasoningEffort(d.codexReasoningEffort);
    setClaudeModel(d.claudeModel);
  }, [configQuery.data]);

  // Load selected API backend profile into the draft inputs whenever backend changes
  useEffect(() => {
    if (!isApiBackend(backend)) return;
    const saved = configQuery.data?.apiProfiles[backend];
    const defaults = API_BACKEND_DEFAULTS[backend];
    setApiBaseUrl(saved?.baseUrl ?? defaults.baseUrl);
    setApiProtocol(saved?.protocol ?? defaults.protocol);
    setApiModel(saved?.model ?? defaults.model);
    setUseLocalCcAuth(Boolean(saved?.useLocalCommandCodeAuth));
    setApiKeyInput("");
    setDiscoveredModels([]);
  }, [backend, configQuery.data]);

  const activeApiMeta = isApiBackend(backend) ? configQuery.data?.apiProfiles[backend] : null;

  const saveMutation = useMutation({
    mutationFn: (clearApiKey: boolean) =>
      saveConfig({
        enabled,
        triggerMode,
        backend,
        displayMode,
        timelineStyle,
        maxSuggestions,
        language,
        skipBackgroundAgents,
        autoPrefillComposer,
        acceptWithRightArrow,
        antigravityModel,
        antigravityThinking,
        codexModel,
        codexReasoningEffort,
        claudeModel,
        ...(isApiBackend(backend)
          ? {
              apiProfileUpdate: {
                backend,
                baseUrl: apiBaseUrl.trim(),
                protocol: apiProtocol,
                model: apiModel.trim(),
                apiKey: apiKeyInput.trim() || undefined,
                clearApiKey,
                ...(backend === "command-code"
                  ? { useLocalCommandCodeAuth: useLocalCcAuth }
                  : {}),
              },
            }
          : {}),
      }),
    onSuccess(saved) {
      setApiKeyInput("");
      onConfigSaved?.(saved);
      void queryClient.invalidateQueries({ queryKey: ["paseo-prompt-predictor"] });
      toast.show(copy.savedToast, { variant: "success" });
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      // Save current edits first so the test verifies what the user sees on screen
      const saved = await saveConfig({
        enabled,
        triggerMode,
        backend,
        displayMode,
        timelineStyle,
        maxSuggestions,
        language,
        skipBackgroundAgents,
        autoPrefillComposer,
        acceptWithRightArrow,
        antigravityModel,
        antigravityThinking,
        codexModel,
        codexReasoningEffort,
        claudeModel,
        ...(isApiBackend(backend)
          ? {
              apiProfileUpdate: {
                backend,
                baseUrl: apiBaseUrl.trim(),
                protocol: apiProtocol,
                model: apiModel.trim(),
                apiKey: apiKeyInput.trim() || undefined,
                ...(backend === "command-code"
                  ? { useLocalCommandCodeAuth: useLocalCcAuth }
                  : {}),
              },
            }
          : {}),
      });
      setApiKeyInput("");
      onConfigSaved?.(saved);
      void queryClient.invalidateQueries({ queryKey: ["paseo-prompt-predictor"] });
      return testBackend({ backend });
    },
    onSuccess(res) {
      if (res.ok) {
        toast.show(
          formatTemplate(copy.testOkToast, {
            ms: res.latencyMs,
            sample: res.sample ?? "OK",
          }),
          { variant: "success" },
        );
      } else {
        toast.error(formatTemplate(copy.testFailToast, { error: res.error ?? "Unknown error" }));
      }
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const fetchModelsMutation = useMutation({
    mutationFn: async () => {
      if (!isApiBackend(backend)) return { ok: false, models: [] as string[], error: "Not API" };
      return listApiModels({
        backend,
        baseUrl: apiBaseUrl.trim(),
        apiKey: apiKeyInput.trim() || undefined,
      });
    },
    onSuccess(res) {
      if (res.ok) {
        setDiscoveredModels(res.models);
        toast.show(formatTemplate(copy.fetchModelsOkToast, { count: res.models.length }), {
          variant: "success",
        });
      } else {
        toast.error(
          formatTemplate(copy.fetchModelsFailToast, { error: res.error ?? "Unknown error" }),
        );
      }
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const agyModelOptions = useMemo(() => {
    const base =
      liveAgyModels.length > 0
        ? liveAgyModels
        : DEFAULT_ANTIGRAVITY_MODELS.map((id) => ({ label: id, value: id }));
    if (antigravityModel && !base.some((o) => o.value === antigravityModel)) {
      return [{ label: antigravityModel, value: antigravityModel }, ...base];
    }
    return base;
  }, [liveAgyModels, antigravityModel]);

  const codexModelOptions = useMemo(() => {
    const base =
      liveCodexModels.length > 0
        ? liveCodexModels
        : DEFAULT_CODEX_MODELS.map((id) => ({ label: id, value: id }));
    if (codexModel && !base.some((o) => o.value === codexModel)) {
      return [{ label: codexModel, value: codexModel }, ...base];
    }
    return base;
  }, [liveCodexModels, codexModel]);

  const claudeModelOptions = useMemo(() => {
    const merged = [...DEFAULT_CLAUDE_MODELS, ...liveClaudeModels];
    if (claudeModel && !merged.some((o) => o.value === claudeModel)) {
      return [{ label: claudeModel, value: claudeModel }, ...merged];
    }
    return merged;
  }, [liveClaudeModels, claudeModel]);

  const apiQuickModels = useMemo(() => {
    if (!isApiBackend(backend)) return [];
    const presetModels = API_BACKEND_DEFAULTS[backend].models;
    return Array.from(new Set([...discoveredModels, ...presetModels])).slice(0, 24);
  }, [backend, discoveredModels]);

  return (
    <View style={{ padding: layout.compact ? 12 : 16, gap: 16 }}>
      {/* 1. Engine Selector */}
      <SettingsSection title={copy.secEngine}>
        <SettingsCard>
          <View style={{ padding: 12, gap: 10 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "600" }}>
              {copy.lblCliProviders}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {CLI_BACKENDS.map((id) => {
                const selected = backend === id;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    onPress={() => setBackend(id)}
                    style={{
                      paddingHorizontal: 11,
                      paddingVertical: 8,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: selected ? theme.colors.accent : theme.colors.border,
                      backgroundColor: selected ? theme.colors.accent : theme.colors.surface0,
                    }}
                  >
                    <Text
                      style={{
                        color: selected ? theme.colors.accentForeground : theme.colors.foreground,
                        fontSize: 12,
                        fontWeight: selected ? "700" : "500",
                      }}
                    >
                      {copy.backendLabels[id]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 11.5,
                fontWeight: "600",
                marginTop: 4,
              }}
            >
              {copy.lblApiProviders}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {API_BACKENDS.map((id) => {
                const selected = backend === id;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    onPress={() => setBackend(id)}
                    style={{
                      paddingHorizontal: 11,
                      paddingVertical: 8,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: selected ? theme.colors.accent : theme.colors.border,
                      backgroundColor: selected ? theme.colors.accent : theme.colors.surface0,
                    }}
                  >
                    <Text
                      style={{
                        color: selected ? theme.colors.accentForeground : theme.colors.foreground,
                        fontSize: 12,
                        fontWeight: selected ? "700" : "500",
                      }}
                    >
                      {copy.backendLabels[id]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </SettingsCard>
      </SettingsSection>

      {/* 2. Engine-Specific Configuration */}
      <SettingsSection title={`${copy.secEngineConfig} · ${copy.backendLabels[backend]}`}>
        <SettingsCard>
          {backend === "antigravity-acp" ? (
            <>
              <View
                style={{
                  padding: 12,
                  backgroundColor: theme.colors.surface2,
                  borderBottomWidth: 1,
                  borderBottomColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11.5, lineHeight: 17 }}>
                  {copy.antigravityThinNotice}
                </Text>
              </View>
              <SettingsSelect
                label={copy.lblModel}
                value={antigravityModel}
                options={agyModelOptions}
                onValueChange={setAntigravityModel}
              />
              <SettingsSelect
                label={copy.lblThinking}
                value={antigravityThinking}
                options={[
                  { label: "Low (推荐 · 最快)", value: "low" },
                  { label: "Medium", value: "medium" },
                  { label: "High", value: "high" },
                ]}
                onValueChange={setAntigravityThinking}
              />
            </>
          ) : null}

          {backend === "codex" ? (
            <>
              <SettingsSelect
                label={copy.lblModel}
                value={codexModel}
                options={codexModelOptions}
                onValueChange={setCodexModel}
              />
              <SettingsSelect
                label={copy.lblReasoning}
                value={codexReasoningEffort}
                options={[
                  { label: "Low (推荐 · 最快)", value: "low" },
                  { label: "Medium", value: "medium" },
                  { label: "High", value: "high" },
                ]}
                onValueChange={setCodexReasoningEffort}
              />
            </>
          ) : null}

          {backend === "claude" ? (
            <SettingsSelect
              label={copy.lblModel}
              value={claudeModel}
              options={claudeModelOptions}
              onValueChange={setClaudeModel}
            />
          ) : null}

          {isApiBackend(backend) ? (
            <>
              {backend === "command-code" ? (
                <View
                  style={{
                    padding: 12,
                    backgroundColor: theme.colors.surface2,
                    borderBottomWidth: 1,
                    borderBottomColor: theme.colors.border,
                  }}
                >
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, lineHeight: 17 }}>
                    {copy.commandCodeNotice}
                  </Text>
                </View>
              ) : null}

              {backend === "xiaomi-mimo" ? (
                <View
                  style={{
                    padding: 12,
                    backgroundColor: theme.colors.surface2,
                    borderBottomWidth: 1,
                    borderBottomColor: theme.colors.border,
                  }}
                >
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, lineHeight: 17 }}>
                    {copy.mimoNotice}
                  </Text>
                </View>
              ) : null}

              <SettingsRow label={copy.lblSubPresets}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                  {API_BACKEND_DEFAULTS[backend].subPresets.map((preset) => {
                    const active = apiBaseUrl.trim().replace(/\/+$/, "") === preset.baseUrl;
                    return (
                      <Pressable
                        key={preset.id}
                        accessibilityRole="button"
                        onPress={() => {
                          setApiBaseUrl(preset.baseUrl);
                          setApiProtocol(preset.protocol);
                          setApiModel(preset.defaultModel);
                        }}
                        style={{
                          paddingHorizontal: 9,
                          paddingVertical: 5,
                          borderRadius: 7,
                          borderWidth: 1,
                          borderColor: active ? theme.colors.accent : theme.colors.border,
                          backgroundColor: active ? theme.colors.surface2 : theme.colors.surface0,
                        }}
                      >
                        <Text
                          style={{
                            color: active ? theme.colors.accent : theme.colors.foreground,
                            fontSize: 11.5,
                            fontWeight: active ? "600" : "400",
                          }}
                        >
                          {preset.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </SettingsRow>

              <SettingsRow label={copy.lblBaseUrl}>
                <TextInput
                  value={apiBaseUrl}
                  onChangeText={setApiBaseUrl}
                  placeholder="https://api.deepseek.com/v1"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </SettingsRow>

              <SettingsSelect
                label={copy.lblProtocol}
                value={apiProtocol}
                options={[
                  {
                    label: isZh
                      ? "Auto 自动识别（Claude 走 /messages，其余走 /chat/completions）"
                      : "Auto (Anthropic /messages for Claude, OpenAI otherwise)",
                    value: "auto",
                  },
                  { label: "OpenAI (/chat/completions)", value: "openai" },
                  { label: "Anthropic (/messages)", value: "anthropic" },
                ]}
                onValueChange={(v) => setApiProtocol(v as ApiProtocol)}
              />

              <SettingsRow label={copy.lblModel}>
                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <TextInput
                        value={apiModel}
                        onChangeText={setApiModel}
                        placeholder="model-id"
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      disabled={fetchModelsMutation.isPending}
                      onPress={() => fetchModelsMutation.mutate()}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface2,
                        opacity: fetchModelsMutation.isPending ? 0.5 : 1,
                      }}
                    >
                      <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "600" }}>
                        {fetchModelsMutation.isPending ? copy.lblFetchingModels : copy.lblFetchModels}
                      </Text>
                    </Pressable>
                  </View>

                  {apiQuickModels.length > 0 ? (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      {apiQuickModels.map((m) => {
                        const selected = apiModel.trim() === m;
                        return (
                          <Pressable
                            key={m}
                            accessibilityRole="button"
                            onPress={() => setApiModel(m)}
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: selected ? theme.colors.accent : theme.colors.border,
                              backgroundColor: selected ? theme.colors.accent : theme.colors.surface0,
                            }}
                          >
                            <Text
                              style={{
                                color: selected ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                                fontSize: 11,
                              }}
                            >
                              {m}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              </SettingsRow>

              <SettingsRow
                label={copy.lblApiKey}
                hint={
                  activeApiMeta?.hasApiKey
                    ? `${copy.lblApiKeyConfigured}: ${activeApiMeta.apiKeyPreview}`
                    : copy.lblApiKeyEmpty
                }
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <TextInput
                      value={apiKeyInput}
                      onChangeText={setApiKeyInput}
                      placeholder={
                        activeApiMeta?.hasApiKey
                          ? activeApiMeta.apiKeyPreview
                          : "sk-... / tp-..."
                      }
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>
                  {activeApiMeta?.hasApiKey ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={saveMutation.isPending}
                      onPress={() => saveMutation.mutate(true)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface2,
                      }}
                    >
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
                        {copy.lblClearKey}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </SettingsRow>

              {backend === "command-code" ? (
                <SettingsSwitch
                  label={copy.lblUseLocalCcAuth}
                  value={useLocalCcAuth}
                  onValueChange={setUseLocalCcAuth}
                />
              ) : null}
            </>
          ) : null}
        </SettingsCard>
      </SettingsSection>

      {/* 3. General Behavior */}
      <SettingsSection title={copy.secGeneral}>
        <SettingsCard>
          <SettingsSwitch label={copy.lblEnabled} value={enabled} onValueChange={setEnabled} />
          <SettingsSelect
            label={copy.lblTriggerMode}
            value={triggerMode}
            options={[
              {
                label: isZh ? "自动（每轮回复结束后）" : "Auto (after every completed turn)",
                value: "auto",
              },
              {
                label: isZh ? "仅手动（点击刷新或 /predict）" : "Manual only (Refresh or /predict)",
                value: "manual",
              },
            ]}
            onValueChange={(v) => setTriggerMode(v as TriggerMode)}
          />
          <SettingsSelect
            label={copy.lblDisplayMode}
            value={displayMode}
            options={[
              {
                label: isZh
                  ? "桌面 Tab 灰色占位 + 弹窗多候选（推荐）"
                  : "Ghost Tab Placeholder + Composer Pill (Recommended)",
                value: "both",
              },
              {
                label: isZh ? "仅桌面 Tab 灰色占位（移动端降级为卡片）" : "Ghost Tab Placeholder only",
                value: "placeholder",
              },
              {
                label: isZh ? "仅底部 ✨ 预测弹窗" : "Composer Pill Popover only",
                value: "pill",
              },
              {
                label: isZh ? "消息流卡片（每次追加在回复下方）" : "Timeline Card below reply",
                value: "timeline",
              },
            ]}
            onValueChange={(v) => setDisplayMode(v as DisplayMode)}
          />
          <SettingsSelect
            label={copy.lblTimelineStyle}
            value={timelineStyle}
            options={[
              {
                label: isZh ? "紧凑胶囊（Chip · 推荐）" : "Compact Chips (Recommended)",
                value: "chips",
              },
              {
                label: isZh ? "详细卡片（展示完整文案与快捷按钮）" : "Detailed Cards",
                value: "cards",
              },
            ]}
            onValueChange={(v) => setTimelineStyle(v as TimelineStyle)}
          />
          <SettingsSelect
            label={copy.lblMaxSuggestions}
            value={String(maxSuggestions)}
            options={[
              { label: "1", value: "1" },
              { label: "2", value: "2" },
              { label: "3", value: "3" },
              { label: "4", value: "4" },
            ]}
            onValueChange={(v) => setMaxSuggestions(Number(v))}
          />
          <SettingsSelect
            label={copy.lblLanguage}
            value={language}
            options={[
              { label: isZh ? "自动跟随会话语言" : "Auto (follow conversation)", value: "auto" },
              { label: "简体中文", value: "zh" },
              { label: "English", value: "en" },
            ]}
            onValueChange={(v) => setLanguage(v as LanguageMode)}
          />
          <SettingsSwitch
            label={copy.lblAcceptWithRightArrow}
            value={acceptWithRightArrow}
            onValueChange={setAcceptWithRightArrow}
          />
          <SettingsSwitch
            label={copy.lblSkipBackground}
            value={skipBackgroundAgents}
            onValueChange={setSkipBackgroundAgents}
          />
          <SettingsSwitch
            label={copy.lblAutoPrefill}
            value={autoPrefillComposer}
            onValueChange={setAutoPrefillComposer}
          />
        </SettingsCard>
      </SettingsSection>

      {/* 4. Actions */}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Pressable
          accessibilityRole="button"
          disabled={saveMutation.isPending || testMutation.isPending}
          onPress={() => saveMutation.mutate(false)}
          style={{
            flex: 1,
            paddingVertical: 11,
            borderRadius: 10,
            backgroundColor: theme.colors.accent,
            alignItems: "center",
            opacity: saveMutation.isPending ? 0.6 : 1,
          }}
        >
          <Text style={{ color: theme.colors.accentForeground, fontWeight: "700", fontSize: 13 }}>
            {saveMutation.isPending ? copy.lblSaving : copy.lblSave}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          disabled={testMutation.isPending || saveMutation.isPending}
          onPress={() => testMutation.mutate()}
          style={{
            flex: 1,
            paddingVertical: 11,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
            alignItems: "center",
            opacity: testMutation.isPending ? 0.6 : 1,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
            {testMutation.isPending ? copy.lblTesting : copy.lblTest}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
