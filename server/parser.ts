import type { PredictionItem } from "../shared/contracts";

const MAX_SINGLE_CHARS = 140;
const WRAPPING_TAG = /^<([a-z_-]+)>([\s\S]*)<\/\1>$/i;
const LEADING_LABEL =
  /^(suggestion|suggested (message|prompt|reply)|next message|reply|response|answer|建议|下一句|回复)\s*[:：]\s*/i;
const WRAPPING_QUOTES = /^(["'`“”‘’「」『』])([\s\S]*)\1$|^“([\s\S]*)”$|^「([\s\S]*)」$/;

const REJECTIONS: ReadonlyArray<(text: string, lower: string) => boolean> = [
  (_, lower) => /^(none|nothing|n\/a|no suggestion|no reply|silence)\b/.test(lower),
  (text) => /^(无|没有|不需要|暂无)$/.test(text),
  (_, lower) => /^(i'll|i will|let me|here's|here is|i can|i've)\b/.test(lower),
  (_, lower) => /^(sure|ok|okay)[,!]\s+i\b/.test(lower),
  (text) => /^(我来|我会|我将|好的，我|下面我)/.test(text),
];

function unwrap(text: string): string {
  let current = text.trim();
  for (let pass = 0; pass < 3; pass += 1) {
    const next = current
      .replace(WRAPPING_TAG, (_, __, inner: string) => inner)
      .replace(LEADING_LABEL, "")
      .replace(WRAPPING_QUOTES, (_, __, a?: string, b?: string, c?: string) => a ?? b ?? c ?? "")
      .trim();
    if (next === current) return next;
    current = next;
  }
  return current;
}

export function normalizePromptText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = unwrap(raw).replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > MAX_SINGLE_CHARS * 2) return null;
  const lower = cleaned.toLowerCase();
  if (REJECTIONS.some((reject) => reject(cleaned, lower))) return null;
  return cleaned;
}

function makeShortLabel(text: string): string {
  const clean = text.replace(/[`*_#]/g, "").trim();
  if (clean.length <= 26) return clean;
  return `${clean.slice(0, 25)}…`;
}

export function parsePredictionsFromModel(raw: string, maxSuggestions: number): PredictionItem[] {
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  if (!trimmed) return [];

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const objStart = trimmed.indexOf("{");
    const objEnd = trimmed.lastIndexOf("}");
    const arrStart = trimmed.indexOf("[");
    const arrEnd = trimmed.lastIndexOf("]");
    const slices: string[] = [];
    if (objStart >= 0 && objEnd > objStart) slices.push(trimmed.slice(objStart, objEnd + 1));
    if (arrStart >= 0 && arrEnd > arrStart) slices.push(trimmed.slice(arrStart, arrEnd + 1));
    for (const s of slices) {
      try {
        parsed = JSON.parse(s);
        break;
      } catch {
        // try next slice
      }
    }
  }

  const out: PredictionItem[] = [];
  const seen = new Set<string>();

  const pushItem = (promptRaw: string, labelRaw?: string, reasonRaw?: string) => {
    const prompt = normalizePromptText(promptRaw);
    if (!prompt) return;
    const dedupKey = prompt.toLowerCase();
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    const label =
      typeof labelRaw === "string" && labelRaw.trim()
        ? labelRaw.trim().slice(0, 42)
        : makeShortLabel(prompt);
    const reason =
      typeof reasonRaw === "string" && reasonRaw.trim()
        ? reasonRaw.trim().slice(0, 80)
        : undefined;
    out.push({
      id: `pred-${out.length + 1}`,
      label,
      prompt,
      reason,
    });
  };

  if (parsed && typeof parsed === "object") {
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { suggestions?: unknown }).suggestions)
        ? ((parsed as { suggestions: unknown[] }).suggestions)
        : [];
    for (const entry of list) {
      if (typeof entry === "string") {
        pushItem(entry);
      } else if (entry && typeof entry === "object") {
        const rec = entry as Record<string, unknown>;
        if (typeof rec.prompt === "string") {
          pushItem(
            rec.prompt,
            typeof rec.label === "string" ? rec.label : undefined,
            typeof rec.reason === "string" ? rec.reason : undefined,
          );
        }
      }
      if (out.length >= maxSuggestions) break;
    }
  }

  // Fallback: single-line or bullet-list plain text reply
  if (out.length === 0) {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
      .filter(Boolean);
    for (const line of lines) {
      if (line.startsWith("{") || line.startsWith("}") || line.startsWith("[") || line.startsWith("]")) {
        continue;
      }
      pushItem(line);
      if (out.length >= maxSuggestions) break;
    }
  }

  return out.slice(0, maxSuggestions);
}

export function buildPredictionPromptPair(params: {
  transcript: string;
  gitSummary: string;
  lang: "zh" | "en";
  maxSuggestions: number;
  previousPrompts?: string[];
}): { systemPrompt: string; userPrompt: string } {
  const langRule =
    params.lang === "zh"
      ? "All labels, prompts, and reasons MUST be in natural, concise Simplified Chinese matching the developer's tone."
      : "All labels, prompts, and reasons MUST be in natural, concise English matching the developer's tone.";

  const systemPrompt = [
    "You predict the next message(s) a developer is most likely to send to their AI coding agent.",
    "Base predictions strictly on the recent conversation and the assistant's latest conclusion.",
    "Write every `prompt` in the developer's voice (direct, natural, actionable, ready to send as-is). Keep the #1 suggestion concise (ideally one short sentence) so it works cleanly as an inline Tab-to-accept placeholder.",
    "Never write as the assistant, never praise or thank, never call tools or read files.",
    `Return ONLY valid JSON with no markdown fence or extra commentary: {"suggestions":[{"label":"short 3-10 word title","prompt":"exact message the developer would send","reason":"brief 1-line why"}]}.`,
    `Provide up to ${params.maxSuggestions} distinct, non-redundant suggestions ordered from most likely to alternative follow-ups. Return {"suggestions":[]} if no clear next step exists.`,
    langRule,
  ].join(" ");

  const parts = [
    `CONVERSATION:\n${params.transcript}`,
    params.gitSummary ? `WORKSPACE GIT STATUS:\n${params.gitSummary}` : "",
    params.previousPrompts && params.previousPrompts.length > 0
      ? `AVOID REPEATING THESE PREVIOUS SUGGESTIONS (offer fresh angles):\n- ${params.previousPrompts.join("\n- ")}`
      : "",
    "Respond with the JSON object only.",
  ].filter(Boolean);

  return { systemPrompt, userPrompt: parts.join("\n\n") };
}

export function buildOptimizePromptPair(params: {
  draft: string;
  recentTranscript: string;
  gitSummary: string;
  lang: "zh" | "en";
}): { systemPrompt: string; userPrompt: string } {
  const langRule =
    params.lang === "zh"
      ? "Output the rewritten prompt in clear, natural Simplified Chinese."
      : "Output the rewritten prompt in clear, natural English.";

  const systemPrompt = [
    "You rewrite a developer's rough prompt draft into a crisp, specific, actionable prompt for an AI coding agent.",
    "Preserve the user's exact intent, incorporate relevant context if helpful, and keep it concise without fluff.",
    "Do NOT call any tools or read any files.",
    "Output ONLY the rewritten prompt text with no quotes, no preamble, and no markdown code fence.",
    langRule,
  ].join(" ");

  const parts = [
    `USER DRAFT:\n${params.draft}`,
    params.recentTranscript ? `RECENT CONTEXT:\n${params.recentTranscript}` : "",
    params.gitSummary ? `GIT STATUS:\n${params.gitSummary}` : "",
  ].filter(Boolean);

  return { systemPrompt, userPrompt: parts.join("\n\n") };
}

export function buildMergePromptPair(params: {
  prompts: readonly string[];
  draft?: string;
  recentTranscript: string;
  gitSummary: string;
  lang: "zh" | "en";
}): { systemPrompt: string; userPrompt: string } {
  const langRule =
    params.lang === "zh"
      ? "Output the merged prompt in clear, natural Simplified Chinese."
      : "Output the merged prompt in clear, natural English.";

  const systemPrompt = [
    "You merge multiple selected follow-up prompts (and an optional developer draft/note) into ONE cohesive, natural, actionable prompt for an AI coding agent.",
    "Preserve every distinct task, requirement, and constraint from all selected items and the developer draft.",
    "Eliminate redundancy, order steps logically, and write in the developer's direct voice so it is ready to send as-is.",
    "Do NOT call any tools or read any files.",
    "Output ONLY the merged prompt text with no quotes, no preamble, and no markdown code fence.",
    langRule,
  ].join(" ");

  const numberedItems = params.prompts.map((p, idx) => `${idx + 1}. ${p.trim()}`).join("\n");
  const trimmedDraft = params.draft?.trim() ?? "";

  const parts = [
    `SELECTED PROMPTS TO MERGE:\n${numberedItems}`,
    trimmedDraft ? `DEVELOPER DRAFT / EXTRA NOTE:\n${trimmedDraft}` : "",
    params.recentTranscript ? `RECENT CONTEXT:\n${params.recentTranscript}` : "",
    params.gitSummary ? `GIT STATUS:\n${params.gitSummary}` : "",
  ].filter(Boolean);

  return { systemPrompt, userPrompt: parts.join("\n\n") };
}
