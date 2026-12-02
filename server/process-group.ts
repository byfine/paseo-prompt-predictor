import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

export interface GroupOps {
  signal(signal: NodeJS.Signals | 0): void;
  sleep(ms: number): Promise<void>;
  now(): number;
}

/**
 * Terminates a detached POSIX process group gracefully (SIGTERM -> grace -> SIGKILL),
 * handling ESRCH and macOS EPERM race conditions cleanly.
 */
export async function stopGroup(ops: GroupOps, graceMs = 1000): Promise<void> {
  let gone = false;
  const attempt = async (signal: NodeJS.Signals | 0): Promise<"ok" | "gone" | "denied"> => {
    if (gone) return "gone";
    for (let retry = 0; retry < 3; retry++) {
      try {
        ops.signal(signal);
        return "ok";
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ESRCH") {
          gone = true;
          return "gone";
        }
        if (code !== "EPERM") return "denied";
        if (retry < 2) await ops.sleep(25);
      }
    }
    return "denied";
  };

  if ((await attempt("SIGTERM")) === "gone") return;
  const until = ops.now() + Math.max(0, graceMs);
  while (ops.now() < until) {
    const state = await attempt(0);
    if (state === "gone" || state === "denied") break;
    await ops.sleep(20);
  }
  await attempt("SIGKILL");
}

export async function stopProcessGroup(pid: number | undefined, graceMs = 1000): Promise<void> {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
    }
    const until = performance.now() + Math.max(50, Math.min(graceMs, 1000));
    while (performance.now() < until) {
      try {
        process.kill(pid, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
      }
      await sleep(15);
    }
    return;
  }
  await stopGroup(
    {
      signal: (sig) => {
        process.kill(-pid, sig);
      },
      sleep,
      now: () => performance.now(),
    },
    graceMs,
  );
}
