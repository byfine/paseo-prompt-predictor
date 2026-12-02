import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { getNeutralWorkdir } from "../config";
import { stopProcessGroup } from "../process-group";

const MIN_AGY_VERSION: readonly [number, number, number] = [1, 5, 15];
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_TURNS = 10;
const DEFAULT_IDLE_TTL_MS = 10 * 60 * 1000;
const HANDSHAKE_TIMEOUT_MS = 30_000;

interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

interface AcpConfigOption {
  id: string;
  category?: string;
  currentValue?: string;
  options?: Array<{ value: string; name?: string } | { options?: Array<{ value: string }> }>;
}

export interface AntigravityAcpInput {
  prompt: string;
  model: string;
  thinking: string;
  timeoutMs: number;
  signal: AbortSignal;
  /** Optional launch override for unit tests. */
  launchOverride?: {
    command: string;
    args: string[];
    env?: Record<string, string>;
    cwd?: string;
    skipVersionCheck?: boolean;
  };
}

export function parseSemver(stdout: string): [number, number, number] | null {
  const m = stdout.match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isVersionAtLeast(
  actual: readonly [number, number, number],
  min: readonly [number, number, number],
): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (actual[i]! > min[i]!) return true;
    if (actual[i]! < min[i]!) return false;
  }
  return true;
}

function isExecutable(filePath: string): boolean {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveAgyBinary(): string | null {
  const binName = process.platform === "win32" ? "agy.exe" : "agy";
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, binName);
    if (isExecutable(candidate)) return candidate;
  }
  for (const fallback of [
    path.join(os.homedir(), ".local", "bin", binName),
    "/opt/homebrew/bin/agy",
    "/usr/local/bin/agy",
  ]) {
    if (isExecutable(fallback)) return fallback;
  }
  return null;
}

let verifiedAgyBin: string | null = null;

async function ensureAgyVersion(binary: string, timeoutMs: number): Promise<void> {
  if (verifiedAgyBin === binary) return;
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(
      binary,
      ["--version"],
      { encoding: "utf8", timeout: Math.min(timeoutMs, 10_000), maxBuffer: 8192 },
      (err, out) => {
        if (err) reject(new Error(`无法检查 agy 版本: ${err.message}`));
        else resolve(out);
      },
    );
  });
  const version = parseSemver(stdout);
  if (!version || !isVersionAtLeast(version, MIN_AGY_VERSION)) {
    throw new Error(
      `Antigravity ACP Thin Client 需要 agy >= ${MIN_AGY_VERSION.join(".")}，当前检测到: ${stdout.trim() || "unknown"}`,
    );
  }
  verifiedAgyBin = binary;
}

function optionHasValue(opt: AcpConfigOption, target: string): boolean {
  if (!Array.isArray(opt.options)) return true;
  for (const item of opt.options) {
    if ("value" in item && item.value === target) return true;
    if ("options" in item && Array.isArray(item.options)) {
      if (item.options.some((nested) => nested.value === target)) return true;
    }
  }
  return false;
}

interface PendingRequest {
  resolve: (result: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

/**
 * Pure Thin-Client ACP session talking directly to `agy acp --disable-telemetry`.
 *
 * Account-safety invariants (aligned with Google Antigravity ACP ToS & robbin/paseo-antigravity):
 * 1. NEVER invokes `agy -p` headless CLI mode.
 * 2. NEVER injects custom systemPrompt overrides (`_meta.antigravity.systemPrompt`).
 * 3. NEVER passes custom MCP servers (`mcpServers: []`) or serialized tool definitions.
 * 4. NEVER alters `GEMINI_HOME`, `SSH_*`, `BROWSER`, or touches private credential stores.
 * 5. Rejects any `session/request_permission` immediately so tools never run.
 * 6. Cleans up detached POSIX process groups deterministically on shutdown/error.
 */
class ThinAcpSession {
  private child: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private decoder = new StringDecoder("utf8");
  private buffer = "";
  private closed = false;
  private closing: Promise<void> | null = null;
  private sessionId = "";
  private configOptions: AcpConfigOption[] = [];
  private activeTextChunks: string[] | null = null;
  turnCount = 0;
  idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
    this.child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      detached: process.platform !== "win32",
      stdio: "pipe",
    });

    this.child.stderr.resume();
    this.child.stdout.on("data", (chunk: Buffer) => this.onStdout(chunk));
    this.child.stdout.once("end", () => this.onStdoutEnd());
    this.child.once("error", (err) => this.failAll(new Error(`无法启动 agy acp: ${err.message}`)));
    this.child.once("exit", (code, signal) => {
      const detail = signal ? `signal ${signal}` : `exit ${code ?? "unknown"}`;
      this.failAll(new Error(`agy acp 进程已退出 (${detail})`));
    });
  }

  private onStdout(chunk: Buffer): void {
    if (this.closed) return;
    this.buffer += this.decoder.write(chunk);
    this.consumeLines();
  }

  private onStdoutEnd(): void {
    if (this.closed) return;
    this.buffer += this.decoder.end();
    this.consumeLines();
    if (this.buffer.trim()) {
      this.handleLine(this.buffer.trim());
      this.buffer = "";
    }
    this.failAll(new Error("agy acp 输出流提前结束"));
  }

  private consumeLines(): void {
    let pos: number;
    while ((pos = this.buffer.indexOf("\n")) >= 0) {
      if (pos > MAX_FRAME_BYTES) {
        this.failAll(new Error("ACP 消息超过大小限制"));
        void this.close();
        return;
      }
      const line = this.buffer.slice(0, pos).trim();
      this.buffer = this.buffer.slice(pos + 1);
      if (line) this.handleLine(line);
    }
  }

  private handleLine(line: string): void {
    if (
      line.startsWith("Open the following link to authenticate") ||
      line.startsWith("https://accounts.google.com/")
    ) {
      this.failAll(new Error("agy CLI 需要登录，请在本机终端执行 `agy` 登录后重试。"));
      void this.close();
      return;
    }

    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(line) as JsonRpcMessage;
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;

    // Server -> Client request (e.g. tool permission request): immediately reject/cancel so no tool runs.
    if (msg.method && msg.id !== undefined) {
      if (msg.method === "session/request_permission") {
        const options = Array.isArray(msg.params?.options)
          ? (msg.params.options as Array<{ optionId?: string; kind?: string }>)
          : [];
        const rejectOpt = options.find((o) => o.kind === "reject_once" || o.kind === "reject_always");
        const outcome = rejectOpt?.optionId
          ? { outcome: "selected", optionId: rejectOpt.optionId }
          : { outcome: "cancelled" };
        this.writeFrame({ jsonrpc: "2.0", id: msg.id, result: { outcome } });
      } else {
        this.writeFrame({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32601, message: "Unsupported client method in thin predictor" },
        });
      }
      return;
    }

    // Server -> Client notification
    if (msg.method === "session/update" && msg.params) {
      const update = msg.params.update as Record<string, unknown> | undefined;
      if (
        update?.sessionUpdate === "agent_message_chunk" &&
        this.activeTextChunks !== null
      ) {
        const content = update.content as { type?: string; text?: string } | undefined;
        if (content?.type === "text" && typeof content.text === "string") {
          this.activeTextChunks.push(content.text);
        }
      }
      return;
    }

    // Response to one of our requests
    if (typeof msg.id === "number") {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || `ACP error ${msg.error.code ?? ""}`));
      } else {
        entry.resolve(msg.result ?? {});
      }
    }
  }

  private writeFrame(frame: JsonRpcMessage): void {
    if (this.closed || this.child.stdin.destroyed) return;
    try {
      this.child.stdin.write(`${JSON.stringify(frame)}\n`);
    } catch {
      // handled by close/error listeners
    }
  }

  private request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error("ACP 会话已关闭"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      const finish = (err: Error | null, res?: Record<string, unknown>) => {
        if (done) return;
        done = true;
        cleanup();
        this.pending.delete(id);
        if (err) reject(err);
        else resolve(res ?? {});
      };
      const onAbort = () => {
        if (method === "session/prompt" && this.sessionId) {
          this.writeFrame({
            jsonrpc: "2.0",
            method: "session/cancel",
            params: { sessionId: this.sessionId },
          });
        }
        finish(new Error("ACP 请求已取消"));
      };
      const timer = setTimeout(() => {
        if (method === "session/prompt" && this.sessionId) {
          this.writeFrame({
            jsonrpc: "2.0",
            method: "session/cancel",
            params: { sessionId: this.sessionId },
          });
        }
        finish(new Error(`ACP ${method} 超时 (${timeoutMs}ms)`));
      }, Math.max(1000, timeoutMs));

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });

      this.pending.set(id, {
        resolve: (res) => finish(null, res),
        reject: (err) => finish(err),
      });
      this.writeFrame({ jsonrpc: "2.0", id, method, params });
    });
  }

  private failAll(err: Error): void {
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      entry.reject(err);
    }
  }

  async initialize(
    cwd: string,
    model: string,
    thinking: string,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<void> {
    const budget = Math.min(timeoutMs, HANDSHAKE_TIMEOUT_MS);
    await this.request(
      "initialize",
      {
        protocolVersion: 1,
        clientInfo: { name: "paseo-prompt-predictor", version: "0.2.0" },
        clientCapabilities: {},
      },
      budget,
      signal,
    );

    // Thin-client session/new: empty mcpServers, NO _meta.antigravity.systemPrompt injection!
    const created = await this.request(
      "session/new",
      {
        cwd,
        mcpServers: [],
      },
      budget,
      signal,
    );
    const sid = created.sessionId;
    if (typeof sid !== "string" || !sid) {
      throw new Error("ACP session/new 未返回有效的 sessionId");
    }
    this.sessionId = sid;
    this.configOptions = Array.isArray(created.configOptions)
      ? (created.configOptions as AcpConfigOption[])
      : [];

    // Apply model via standard ACP config option when exposed
    const trimmedModel = model.trim();
    if (trimmedModel) {
      const modelOpt = this.configOptions.find((o) => o.category === "model");
      if (modelOpt && modelOpt.currentValue !== trimmedModel && optionHasValue(modelOpt, trimmedModel)) {
        const res = await this.request(
          "session/set_config_option",
          { sessionId: this.sessionId, configId: modelOpt.id, value: trimmedModel },
          budget,
          signal,
        ).catch(() => null);
        if (res && Array.isArray(res.configOptions)) {
          this.configOptions = res.configOptions as AcpConfigOption[];
        }
      }
    }

    // Apply lowest/selected thinking option via standard ACP config option when exposed
    const trimmedThinking = thinking.trim();
    if (trimmedThinking) {
      const thinkOpt = this.configOptions.find((o) => o.category === "thought_level");
      if (thinkOpt && thinkOpt.currentValue !== trimmedThinking && optionHasValue(thinkOpt, trimmedThinking)) {
        const res = await this.request(
          "session/set_config_option",
          { sessionId: this.sessionId, configId: thinkOpt.id, value: trimmedThinking },
          budget,
          signal,
        ).catch(() => null);
        if (res && Array.isArray(res.configOptions)) {
          this.configOptions = res.configOptions as AcpConfigOption[];
        }
      }
    }
  }

  async prompt(text: string, timeoutMs: number, signal: AbortSignal): Promise<string> {
    this.activeTextChunks = [];
    try {
      await this.request(
        "session/prompt",
        {
          sessionId: this.sessionId,
          prompt: [{ type: "text", text }],
        },
        timeoutMs,
        signal,
      );
      return this.activeTextChunks.join("").trim();
    } finally {
      this.activeTextChunks = null;
    }
  }

  isAlive(): boolean {
    return !this.closed && this.child.exitCode === null && this.child.signalCode === null;
  }

  close(): Promise<void> {
    return (this.closing ??= (async () => {
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
      }
      if (!this.closed && this.sessionId && this.child.exitCode === null) {
        await this.request("session/close", { sessionId: this.sessionId }, 1000).catch(() => undefined);
      }
      this.closed = true;
      this.failAll(new Error("ACP 会话已关闭"));
      const exited =
        this.child.exitCode !== null || this.child.signalCode !== null
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, 1500);
              this.child.once("close", () => {
                clearTimeout(timer);
                resolve();
              });
            });
      try {
        this.child.stdin.destroy();
      } catch {}
      await stopProcessGroup(this.child.pid, 1000);
      try {
        this.child.stdout.destroy();
        this.child.stderr.destroy();
      } catch {}
      await exited;
    })());
  }
}

interface PoolSlot {
  key: string;
  queue: Promise<void>;
  session: ThinAcpSession | null;
}

const poolSlots = new Map<string, PoolSlot>();

function getSlot(key: string): PoolSlot {
  let slot = poolSlots.get(key);
  if (!slot) {
    slot = { key, queue: Promise.resolve(), session: null };
    poolSlots.set(key, slot);
  }
  return slot;
}

function enqueue<T>(slot: PoolSlot, task: () => Promise<T>): Promise<T> {
  const next = slot.queue.then(task, task);
  slot.queue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function scheduleEvict(slot: PoolSlot, session: ThinAcpSession): void {
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = setTimeout(() => {
    void enqueue(slot, async () => {
      if (slot.session !== session) return;
      slot.session = null;
      await session.close();
    });
  }, DEFAULT_IDLE_TTL_MS);
  session.idleTimer.unref?.();
}

export async function runAntigravityAcp(input: AntigravityAcpInput): Promise<string> {
  // Custom launchOverride (used in tests) runs unpooled for isolation.
  if (input.launchOverride) {
    const launch = input.launchOverride;
    if (!launch.skipVersionCheck) {
      await ensureAgyVersion(launch.command, input.timeoutMs);
    }
    const cwd = launch.cwd ?? getNeutralWorkdir();
    const session = new ThinAcpSession(launch.command, launch.args, cwd, {
      ...process.env,
      ...launch.env,
    });
    try {
      await session.initialize(cwd, input.model, input.thinking, input.timeoutMs, input.signal);
      return await session.prompt(input.prompt, input.timeoutMs, input.signal);
    } finally {
      await session.close();
    }
  }

  const agyBin = resolveAgyBinary();
  if (!agyBin) {
    throw new Error("未找到官方 agy CLI。请先安装并登录 Antigravity CLI。");
  }
  await ensureAgyVersion(agyBin, input.timeoutMs);

  const key = `${input.model.trim()}|${input.thinking.trim()}`;
  const slot = getSlot(key);

  return enqueue(slot, async () => {
    if (input.signal.aborted) throw new Error("请求已取消");

    if (slot.session && (!slot.session.isAlive() || slot.session.turnCount >= DEFAULT_MAX_TURNS)) {
      const old = slot.session;
      slot.session = null;
      await old.close();
    }

    const reused = slot.session !== null;
    const cwd = getNeutralWorkdir();

    const startFresh = async (): Promise<ThinAcpSession> => {
      const s = new ThinAcpSession(
        agyBin,
        ["acp", "--disable-telemetry"],
        cwd,
        process.env,
      );
      try {
        await s.initialize(cwd, input.model, input.thinking, input.timeoutMs, input.signal);
        return s;
      } catch (err) {
        await s.close();
        throw err;
      }
    };

    if (!slot.session) {
      slot.session = await startFresh();
    }

    const active = slot.session;
    if (active.idleTimer) {
      clearTimeout(active.idleTimer);
      active.idleTimer = null;
    }

    try {
      const text = await active.prompt(input.prompt, input.timeoutMs, input.signal);
      active.turnCount += 1;
      if (active.turnCount >= DEFAULT_MAX_TURNS) {
        slot.session = null;
        await active.close();
      } else {
        scheduleEvict(slot, active);
      }
      return text;
    } catch (err) {
      slot.session = null;
      await active.close();
      if (!reused || input.signal.aborted) throw err;

      // Single clean retry if a previously pooled session expired
      const fresh = await startFresh();
      slot.session = fresh;
      try {
        const text = await fresh.prompt(input.prompt, input.timeoutMs, input.signal);
        fresh.turnCount += 1;
        scheduleEvict(slot, fresh);
        return text;
      } catch (retryErr) {
        slot.session = null;
        await fresh.close();
        throw retryErr;
      }
    }
  });
}

export async function disposeAntigravityAcpPool(): Promise<void> {
  const slots = Array.from(poolSlots.values());
  poolSlots.clear();
  await Promise.allSettled(
    slots.map((slot) =>
      enqueue(slot, async () => {
        if (!slot.session) return;
        const s = slot.session;
        slot.session = null;
        await s.close();
      }),
    ),
  );
}
