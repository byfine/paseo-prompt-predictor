/**
 * Pure utilities for combining multiple predicted prompts and/or an existing
 * composer draft into one coherent prompt without network latency.
 */

const NUMBERED_PREFIX = /^\s*\d+[.)、]\s+/;

function collectUniqueParts(
  prompts: readonly string[],
  draft?: string | null,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const push = (raw: string | null | undefined) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };

  for (const prompt of prompts) {
    push(prompt);
  }
  push(draft);
  return out;
}

/**
 * Joins one or more selected prompts and an optional developer draft into a
 * single ready-to-send prompt:
 * - 0 non-empty parts -> ""
 * - 1 part -> returned verbatim
 * - >=2 single-line unnumbered parts -> numbered list ("1. ...\n2. ...")
 * - >=2 parts where any part is multiline or already numbered -> blank-line paragraphs ("\n\n")
 */
export function composeMergedPrompt(
  prompts: readonly string[],
  draft?: string | null,
): string {
  const parts = collectUniqueParts(prompts, draft);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0]!;

  const useParagraphs = parts.some(
    (part) => /\r?\n/.test(part) || NUMBERED_PREFIX.test(part),
  );
  if (useParagraphs) {
    return parts.join("\n\n");
  }
  return parts.map((part, idx) => `${idx + 1}. ${part}`).join("\n");
}

/**
 * Appends a single predicted prompt onto an existing composer draft without
 * overwriting or renumbering what the user already typed.
 */
export function appendPromptToDraft(
  currentDraft: string | null | undefined,
  addition: string,
): string {
  const base = (currentDraft ?? "").trim();
  const next = addition.trim();
  if (!next) return base;
  if (!base) return next;
  if (base.toLowerCase() === next.toLowerCase()) return base;
  return `${base}\n\n${next}`;
}
