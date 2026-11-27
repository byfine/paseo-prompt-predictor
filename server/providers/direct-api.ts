import type { ApiProtocol } from "../../shared/contracts";
import { isLocalEndpoint, normalizeApiBaseUrl } from "../config";

export interface DirectApiInput {
  baseUrl: string;
  protocol: ApiProtocol;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs: number;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}

export function resolveEffectiveProtocol(
  protocol: ApiProtocol,
  baseUrl: string,
  model: string,
): "openai" | "anthropic" {
  if (protocol === "openai" || protocol === "anthropic") return protocol;
  const lowerUrl = baseUrl.toLowerCase();
  const lowerModel = model.toLowerCase().trim();
  if (lowerUrl.endsWith("/anthropic") || lowerUrl.endsWith("/messages")) {
    return "anthropic";
  }
  // Command Code Provider API requires Anthropic /messages format for Claude models.
  if (
    lowerModel.startsWith("commandcode-messages/") ||
    lowerModel.startsWith("claude-") ||
    lowerModel.includes("/claude-")
  ) {
    return "anthropic";
  }
  return "openai";
}

export function buildEndpointUrl(baseUrl: string, effectiveProtocol: "openai" | "anthropic"): string {
  const normalized = normalizeApiBaseUrl(baseUrl);
  if (!normalized) {
    throw new Error(
      "API Base URL 无效：远程接口必须使用 https://（仅 localhost / 127.0.0.1 / [::1] 允许 http://）。",
    );
  }

  if (effectiveProtocol === "anthropic") {
    if (normalized.endsWith("/messages")) return normalized;
    if (normalized.endsWith("/v1")) return `${normalized}/messages`;
    return `${normalized}/v1/messages`;
  }

  if (normalized.endsWith("/chat/completions")) return normalized;
  return `${normalized}/chat/completions`;
}

export function buildModelsUrl(baseUrl: string): string {
  const normalized = normalizeApiBaseUrl(baseUrl);
  if (!normalized) {
    throw new Error("API Base URL 无效。");
  }
  if (normalized.endsWith("/models")) return normalized;
  if (normalized.endsWith("/chat/completions")) {
    return `${normalized.slice(0, -"/chat/completions".length)}/models`;
  }
  if (normalized.endsWith("/messages")) {
    return `${normalized.slice(0, -"/messages".length)}/models`;
  }
  if (normalized.endsWith("/anthropic")) {
    return `${normalized}/v1/models`;
  }
  return `${normalized}/models`;
}

export async function runDirectApi(input: DirectApiInput): Promise<string> {
  const normalized = normalizeApiBaseUrl(input.baseUrl);
  if (!normalized) {
    throw new Error(
      "API Base URL 无效：远程接口必须使用 https://（仅本机回环允许 http://）。",
    );
  }
  const local = isLocalEndpoint(normalized);
  const apiKey = input.apiKey.trim();
  if (!apiKey && !local) {
    throw new Error("未配置该 API 端点对应的 API Key。");
  }

  const effectiveProtocol = resolveEffectiveProtocol(input.protocol, normalized, input.model);
  const endpoint = buildEndpointUrl(normalized, effectiveProtocol);
  const doFetch = input.fetchImpl ?? fetch;

  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  input.signal.addEventListener("abort", onOuterAbort, { once: true });
  if (input.signal.aborted) controller.abort();

  const timer = setTimeout(() => controller.abort(), Math.max(2000, input.timeoutMs));
  try {
    if (effectiveProtocol === "anthropic") {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
      };
      if (apiKey) {
        headers["x-api-key"] = apiKey;
        headers.Authorization = `Bearer ${apiKey}`;
      }
      const res = await doFetch(endpoint, {
        method: "POST",
        headers,
        signal: controller.signal,
        redirect: "error",
        body: JSON.stringify({
          model: input.model,
          max_tokens: input.maxTokens ?? 600,
          temperature: input.temperature ?? 0.3,
          system: input.systemPrompt,
          messages: [{ role: "user", content: input.userPrompt }],
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}: ${body.slice(0, 220)}`);
      }
      const json = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (json.content ?? [])
        .filter((part) => part.type === "text" && typeof part.text === "string")
        .map((part) => part.text ?? "")
        .join("\n")
        .trim();
      if (!text) throw new Error("Anthropic API 返回内容为空");
      return text;
    }

    // OpenAI-compatible Chat Completions
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await doFetch(endpoint, {
      method: "POST",
      headers,
      signal: controller.signal,
      redirect: "error",
      body: JSON.stringify({
        model: input.model,
        temperature: input.temperature ?? 0.3,
        max_tokens: input.maxTokens ?? 600,
        messages: [
          { role: "system", content: input.systemPrompt },
          { role: "user", content: input.userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${body.slice(0, 220)}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null } }>;
    };
    const content = json.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error("API 返回内容为空");
    return content;
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener("abort", onOuterAbort);
  }
}

export async function fetchApiModels(
  baseUrl: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const url = buildModelsUrl(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const headers: Record<string, string> = {};
    if (apiKey.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
      headers["x-api-key"] = apiKey.trim();
    }
    const res = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: controller.signal,
      redirect: "error",
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${body.slice(0, 180)}`);
    }
    const json = (await res.json()) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ id?: string } | string>;
    };
    const ids: string[] = [];
    if (Array.isArray(json.data)) {
      for (const item of json.data) {
        if (typeof item?.id === "string" && item.id.trim()) ids.push(item.id.trim());
      }
    } else if (Array.isArray(json.models)) {
      for (const item of json.models) {
        if (typeof item === "string" && item.trim()) ids.push(item.trim());
        else if (item && typeof item === "object" && typeof item.id === "string" && item.id.trim()) {
          ids.push(item.id.trim());
        }
      }
    }
    return Array.from(new Set(ids)).slice(0, 100);
  } finally {
    clearTimeout(timer);
  }
}
