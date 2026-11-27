import { execFile } from "node:child_process";
import fs from "node:fs";
import type { LanguageMode } from "../shared/contracts";

const DEFAULT_BUDGET_CHARS = 6000;
const MAX_ENTRY_CHARS = 1500;
const HEAD_CHARS = 300;

export interface TimelineItemLike {
  type?: string;
  text?: string;
  message?: string;
  content?: Array<{ text?: string }>;
  name?: string;
  status?: string;
  detail?: Record<string, unknown>;
}

export interface ConversationSnapshot {
  transcript: string;
  userMessageCount: number;
  hasOlder: boolean;
  latestUserText: string;
  latestAssistantText: string;
  gitSummary: string;
  detectedLang: "zh" | "en";
}

interface Entry {
  role: "User" | "Assistant" | "Tool" | "Error";
  text: string;
}

function extractText(item: TimelineItemLike): string {
  if (typeof item.text === "string") return item.text;
  if (typeof item.message === "string") return item.message;
  if (Array.isArray(item.content)) {
    return item.content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const tail = max - HEAD_CHARS - 3;
  return `${text.slice(0, HEAD_CHARS)} … ${text.slice(text.length - tail)}`;
}

export function detectLanguage(
  preference: LanguageMode,
  userText: string,
  assistantText: string,
): "zh" | "en" {
  if (preference === "zh" || preference === "en") return preference;
  const userCjk = (userText.match(/[\u4e00-\u9fff]/g) ?? []).length;
  if (userCjk >= 2) return "zh";
  const sample = `${userText}\n${assistantText.slice(-800)}`;
  const totalCjk = (sample.match(/[\u4e00-\u9fff]/g) ?? []).length;
  return totalCjk >= 4 ? "zh" : "en";
}

export function buildTranscriptFromItems(
  items: readonly TimelineItemLike[],
  budgetChars = DEFAULT_BUDGET_CHARS,
): {
  transcript: string;
  userMessageCount: number;
  latestUserText: string;
  latestAssistantText: string;
} {
  const entries: Entry[] = [];
  let userMessageCount = 0;

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    let entry: Entry | null = null;
    if (item.type === "user_message") {
      const text = extractText(item).trim();
      if (text) {
        userMessageCount += 1;
        entry = { role: "User", text };
      }
    } else if (item.type === "assistant_message") {
      const text = extractText(item).trim();
      if (text) entry = { role: "Assistant", text };
    } else if (item.type === "tool_call" && typeof item.name === "string") {
      entry = { role: "Tool", text: `${item.name} (${item.status ?? "unknown"})` };
    } else if (item.type === "error") {
      const text = extractText(item).trim();
      if (text) entry = { role: "Error", text };
    }

    if (!entry) continue;
    const prev = entries.at(-1);
    if (entry.role === "Assistant" && prev?.role === "Assistant") {
      prev.text += `\n${entry.text}`;
      continue;
    }
    entries.push(entry);
  }

  let latestUserText = "";
  let latestAssistantText = "";
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const e = entries[i]!;
    if (!latestUserText && e.role === "User") latestUserText = e.text;
    if (!latestAssistantText && e.role === "Assistant") latestAssistantText = e.text;
    if (latestUserText && latestAssistantText) break;
  }

  const lines = entries.map((e) => `${e.role}: ${clip(e.text.trim(), MAX_ENTRY_CHARS)}`);
  const kept: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]!;
    if (used + line.length > budgetChars && kept.length > 0) break;
    kept.unshift(line);
    used += line.length + 1;
  }

  return {
    transcript: kept.join("\n"),
    userMessageCount,
    latestUserText,
    latestAssistantText,
  };
}

export function readCompactGitStatus(cwd?: string | null): Promise<string> {
  return new Promise((resolve) => {
    if (!cwd || !fs.existsSync(cwd)) {
      resolve("");
      return;
    }
    execFile(
      "git",
      ["status", "--short"],
      { cwd, encoding: "utf8", timeout: 2500, maxBuffer: 256 * 1024 },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          resolve("");
          return;
        }
        const lines = stdout
          .trim()
          .split(/\r?\n/)
          .slice(0, 10)
          .map((l) => l.trim());
        resolve(lines.join("; "));
      },
    );
  });
}
