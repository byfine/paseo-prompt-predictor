import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAX_OUTPUT_CHARS = 256 * 1024;
const MAX_DETAIL_CHARS = 300;

export interface CodexCliInput {
  systemPrompt: string;
  userPrompt: string;
  model: string;
  reasoningEffort: string;
  timeoutMs: number;
  signal: AbortSignal;
}

function clip(text: string): string {
  return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}…` : text;
}

export function buildCodexArgs(params: {
  model: string;
  reasoningEffort: string;
  outputFile: string;
}): string[] {
  const args = [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--ignore-rules",
    "--color",
    "never",
    "-o",
    params.outputFile,
  ];
  if (params.model.trim()) {
    args.push("-m", params.model.trim());
  }
  const effort = params.reasoningEffort.trim();
  if (effort) {
    args.push("-c", `model_reasoning_effort="${effort}"`);
  }
  args.push("-");
  return args;
}

export async function runCodexCli(input: CodexCliInput): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), "paseo-predictor-codex-"));
  const outputFile = join(cwd, "last-message.txt");
  try {
    const args = buildCodexArgs({
      model: input.model,
      reasoningEffort: input.reasoningEffort,
      outputFile,
    });
    const combinedPrompt = [
      input.systemPrompt,
      "",
      input.userPrompt,
    ].join("\n");

    const result = await new Promise<{ stdout: string; stderr: string; exitCode: number | null }>((resolve) => {
      const child = spawnProcess("codex", args, { cwd, stdio: "pipe" });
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
        if (stdout.length < MAX_OUTPUT_CHARS) stdout += chunk;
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
      child.stdin.end(combinedPrompt);
    });

    if (input.signal.aborted) throw new Error("Codex 预测已取消");

    let fileText = "";
    try {
      fileText = (await readFile(outputFile, "utf8")).trim();
    } catch {
      // fallback to stdout if output file was not created
    }
    if (result.exitCode === 0 && (fileText || result.stdout.trim())) {
      return fileText || result.stdout.trim();
    }
    const lastErr = clip(result.stderr.trim().split("\n").at(-1) ?? "");
    throw new Error(
      `codex exec 失败 (exit ${result.exitCode ?? "none"}): ${lastErr || "无输出"}`,
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
