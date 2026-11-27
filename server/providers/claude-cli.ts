import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAX_OUTPUT_CHARS = 256 * 1024;
const MAX_DETAIL_CHARS = 300;

export interface ClaudeCliInput {
  systemPrompt: string;
  userPrompt: string;
  model: string;
  timeoutMs: number;
  signal: AbortSignal;
}

interface ClaudeJsonOutput {
  is_error?: unknown;
  subtype?: unknown;
  stop_reason?: unknown;
  result?: unknown;
}

function clip(text: string): string {
  return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}…` : text;
}

export function buildClaudeArgs(model: string, systemPrompt: string): string[] {
  const args = ["-p"];
  if (model.trim()) {
    args.push("--model", model.trim());
  }
  args.push(
    "--system-prompt",
    systemPrompt,
    "--tools",
    "",
    "--disallowedTools",
    "*",
    "--strict-mcp-config",
    "--settings",
    JSON.stringify({ disableAllHooks: true, env: { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" } }),
    "--disable-slash-commands",
    "--no-session-persistence",
    "--output-format",
    "json",
  );
  return args;
}

export function parseClaudeJsonOutput(stdout: string): { ok: true; text: string } | { ok: false; reason: string } {
  const start = stdout.indexOf("{");
  if (start === -1) return { ok: false, reason: "" };
  let parsed: ClaudeJsonOutput;
  try {
    parsed = JSON.parse(stdout.slice(start)) as ClaudeJsonOutput;
  } catch {
    return { ok: false, reason: "Claude CLI 输出了无法解析的 JSON" };
  }
  const subtype = typeof parsed.subtype === "string" ? parsed.subtype : "";
  const result = typeof parsed.result === "string" ? parsed.result : null;
  if (parsed.is_error === true || subtype.startsWith("error")) {
    return { ok: false, reason: clip(result ?? (subtype || "error result")) };
  }
  if (parsed.stop_reason === "max_tokens") {
    return { ok: false, reason: "回复被 max_tokens 截断" };
  }
  if (result === null) {
    return { ok: false, reason: "Claude CLI 缺少 result 字段" };
  }
  return { ok: true, text: result };
}

export async function runClaudeCli(input: ClaudeCliInput): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), "paseo-predictor-claude-"));
  try {
    const args = buildClaudeArgs(input.model, input.systemPrompt);
    const result = await new Promise<{ stdout: string; stderr: string; exitCode: number | null }>((resolve) => {
      const child = spawnProcess("claude", args, { cwd, stdio: "pipe" });
      let stdout = "";
      let stderr = "";
      let settled = false;

      const stop = () => {
        void terminateProcess(child, "SIGKILL").catch(() => undefined);
      };
      const settle = (exitCode: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        input.signal.removeEventListener("abort", stop);
        resolve({ stdout, stderr, exitCode });
      };

      const timer = setTimeout(stop, Math.max(2000, input.timeoutMs));
      input.signal.addEventListener("abort", stop, { once: true });
      if (input.signal.aborted) stop();

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        if (stdout.length > MAX_OUTPUT_CHARS) stop();
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (stderr.length < MAX_OUTPUT_CHARS) stderr += chunk;
      });
      child.on("error", (err) => {
        stderr += err.message;
        settle(null);
      });
      child.on("close", (code) => settle(code));
      child.stdin.on("error", () => undefined);
      child.stdin.end(input.userPrompt);
    });

    if (input.signal.aborted) throw new Error("Claude 预测已取消");
    const parsed = parseClaudeJsonOutput(result.stdout);
    if (result.exitCode === 0 && parsed.ok) return parsed.text;
    const lastStderr = clip(result.stderr.trim().split("\n").at(-1) ?? "");
    throw new Error(
      `claude -p 失败 (exit ${result.exitCode ?? "none"}): ${(!parsed.ok && parsed.reason) || lastStderr || "无输出"}`,
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
