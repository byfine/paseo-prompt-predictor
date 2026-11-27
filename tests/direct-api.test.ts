import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEndpointUrl,
  buildModelsUrl,
  resolveEffectiveProtocol,
  runDirectApi,
} from "../server/providers/direct-api";

test("protocol routing splits Command Code OpenAI vs Anthropic Claude models cleanly", () => {
  assert.equal(
    resolveEffectiveProtocol("auto", "https://api.commandcode.ai/provider/v1", "deepseek/deepseek-v4.1-flash"),
    "openai",
  );
  assert.equal(
    resolveEffectiveProtocol("auto", "https://api.commandcode.ai/provider/v1", "commandcode-messages/claude-sonnet-5"),
    "anthropic",
  );
  assert.equal(
    resolveEffectiveProtocol("auto", "https://api.deepseek.com/anthropic", "deepseek-flash"),
    "anthropic",
  );
  assert.equal(
    resolveEffectiveProtocol("auto", "https://token-plan-cn.xiaomimimo.com/v1", "mimo-v2.6-flash"),
    "openai",
  );
});

test("endpoint builders handle OpenAI, Anthropic, DeepSeek, MiMo, and Command Code URLs", () => {
  assert.equal(
    buildEndpointUrl("https://api.deepseek.com/v1", "openai"),
    "https://api.deepseek.com/v1/chat/completions",
  );
  assert.equal(
    buildEndpointUrl("https://api.deepseek.com/anthropic", "anthropic"),
    "https://api.deepseek.com/anthropic/v1/messages",
  );
  assert.equal(
    buildEndpointUrl("https://api.commandcode.ai/provider/v1", "anthropic"),
    "https://api.commandcode.ai/provider/v1/messages",
  );
  assert.equal(
    buildEndpointUrl("https://token-plan-cn.xiaomimimo.com/v1", "openai"),
    "https://token-plan-cn.xiaomimimo.com/v1/chat/completions",
  );
  assert.equal(
    buildModelsUrl("https://api.commandcode.ai/provider/v1"),
    "https://api.commandcode.ai/provider/v1/models",
  );
});

test("runDirectApi sends Anthropic /messages payload when routed to Anthropic", async () => {
  let seenUrl = "";
  let seenHeaders: Record<string, string> = {};
  let seenBody: Record<string, unknown> = {};

  const mockFetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    seenUrl = String(input);
    seenHeaders = (init?.headers ?? {}) as Record<string, string>;
    seenBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        content: [{ type: "text", text: '{"suggestions":[{"label":"Test","prompt":"Run tests"}]}' }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const text = await runDirectApi({
    baseUrl: "https://api.commandcode.ai/provider/v1",
    protocol: "auto",
    apiKey: "cc-test-key",
    model: "commandcode-messages/claude-sonnet-5",
    systemPrompt: "sys",
    userPrompt: "usr",
    timeoutMs: 5000,
    signal: new AbortController().signal,
    fetchImpl: mockFetch,
  });

  assert.equal(seenUrl, "https://api.commandcode.ai/provider/v1/messages");
  assert.equal(seenHeaders["anthropic-version"], "2023-06-01");
  assert.equal(seenHeaders["x-api-key"], "cc-test-key");
  assert.equal(seenBody.system, "sys");
  assert.match(text, /Run tests/);
});
