import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isVersionAtLeast, parseSemver, runAntigravityAcp } from "../server/providers/antigravity-acp";

test("semver parser enforces minimum agy >= 1.5.15", () => {
  assert.deepEqual(parseSemver("agy 1.5.18\n"), [1, 5, 18]);
  assert.equal(isVersionAtLeast([1, 5, 14], [1, 5, 15]), false);
  assert.equal(isVersionAtLeast([1, 5, 15], [1, 5, 15]), true);
  assert.equal(isVersionAtLeast([1, 6, 0], [1, 5, 15]), true);
});

test("Antigravity ACP Thin Client never injects systemPrompt, uses empty mcpServers, and rejects tool permissions", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-acp-test-"));
  const logFile = path.join(tmpDir, "wire.jsonl");
  const mockServerScript = path.join(tmpDir, "mock-agy-acp.mjs");

  fs.writeFileSync(
    mockServerScript,
    `
import readline from "node:readline";
import fs from "node:fs";
const logPath = process.env.WIRE_LOG;
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");
let curModel = "gemini-4-neon";
let curThinking = "high";
const currentConfig = () => [
  { id: "model", category: "model", currentValue: curModel, options: [{ value: "gemini-3.8-flash" }, { value: "gemini-4-neon" }] },
  { id: "thinking", category: "thought_level", currentValue: curThinking, options: [{ value: "low" }, { value: "high" }] }
];

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  fs.appendFileSync(logPath, line + "\\n");
  const m = JSON.parse(line);
  if (m.method === "initialize") {
    send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    return;
  }
  if (m.method === "session/new") {
    send({
      id: m.id,
      result: {
        sessionId: "sess-thin-1",
        configOptions: currentConfig()
      }
    });
    return;
  }
  if (m.method === "session/set_config_option") {
    if (m.params.configId === "model") curModel = m.params.value;
    if (m.params.configId === "thinking") curThinking = m.params.value;
    send({ id: m.id, result: { configOptions: currentConfig() } });
    return;
  }
  if (m.method === "session/prompt") {
    // Emit a tool permission request first to verify thin client rejects it!
    send({
      id: "perm-1",
      method: "session/request_permission",
      params: {
        sessionId: "sess-thin-1",
        toolCall: { toolCallId: "tc-1", title: "run_command", status: "pending" },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" }
        ]
      }
    });
    // Wait briefly then emit agent_message_chunk and finish
    setTimeout(() => {
      send({
        method: "session/update",
        params: {
          sessionId: "sess-thin-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: '{"suggestions":[{"label":"跑单测","prompt":"运行测试确认通过"}]}' }
          }
        }
      });
      send({ id: m.id, result: { stopReason: "end_turn" } });
    }, 40);
    return;
  }
  if (m.method === "session/close") {
    send({ id: m.id, result: {} });
  }
});
`,
  );

  try {
    const reply = await runAntigravityAcp({
      prompt: "Predict next prompt",
      model: "gemini-3.8-flash",
      thinking: "low",
      timeoutMs: 5000,
      signal: new AbortController().signal,
      launchOverride: {
        command: process.execPath,
        args: [mockServerScript],
        cwd: tmpDir,
        env: { WIRE_LOG: logFile },
        skipVersionCheck: true,
      },
    });

    assert.match(reply, /运行测试确认通过/);

    const frames = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);

    const sessionNew = frames.find((f) => f.method === "session/new");
    assert.ok(sessionNew, "must send session/new");
    const newParams = sessionNew.params as Record<string, unknown>;
    assert.deepEqual(newParams.mcpServers, []);
    assert.equal(newParams._meta, undefined, "thin client must NOT inject _meta/systemPrompt");

    const setConfigs = frames.filter((f) => f.method === "session/set_config_option");
    assert.equal(setConfigs.length, 2, "must apply model and thought_level via standard ACP configOptions");

    const permReply = frames.find((f) => f.id === "perm-1");
    assert.ok(permReply, "must reply to session/request_permission");
    assert.deepEqual(permReply.result, {
      outcome: { outcome: "selected", optionId: "deny" },
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
