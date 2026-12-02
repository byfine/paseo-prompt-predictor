import type { DisplayMode } from "../shared/contracts";

export type ComposerReachState = "pending" | "shown" | "unavailable";

export interface PlaceholderEntry {
  text: string;
  candidates: readonly string[];
  activeIndex: number;
  turnKey: string;
  composer: ComposerReachState;
}

export type PillPresentationKind =
  | "generating"
  | "selected"
  | "paused"
  | "ready"
  | "idle";

export interface PillPresentation {
  visible: boolean;
  kind: PillPresentationKind;
  count: number;
}

export interface PredictionStore {
  subscribe(listener: () => void): () => void;
  get(agentId: string): PlaceholderEntry | undefined;
  entries(): ReadonlyMap<string, PlaceholderEntry>;
  isCompact(): boolean;
  setCompact(compact: boolean): void;
  setPlaceholderEnabled(enabled: boolean): void;
  isPlaceholderEnabled(): boolean;
  setAcceptWithRightArrow(enabled: boolean): void;
  isAcceptWithRightArrow(): boolean;
  offer(agentId: string, textOrCandidates: string | readonly string[], turnKey: string): void;
  cycle(agentId: string, delta: 1 | -1): PlaceholderEntry | undefined;
  remove(agentId: string): void;
  setComposerState(agentId: string, state: ComposerReachState): void;
  // Multi-select merge queue (per agent, bound to current turnKey)
  getSelectedIds(agentId: string): readonly string[];
  toggleSelected(agentId: string, itemId: string, turnKey: string): void;
  clearSelected(agentId: string): void;
  syncTurnSelection(
    agentId: string,
    turnKey: string | null,
    validIds?: readonly string[],
  ): void;
  // Persistent undo buffer (per agent, survives popover close/reopen)
  getPreviousDraft(agentId: string): string | null;
  setPreviousDraft(agentId: string, draft: string | null): void;
  // In-flight manual/auto prediction indicator for dynamic pill label
  isGenerating(agentId: string): boolean;
  setGenerating(agentId: string, generating: boolean): void;
  // Remove all transient state for a closed/removed agent
  clearAgentState(agentId: string): void;
}

export interface KeyEventLike {
  key: string;
  code?: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
}

const EMPTY_IDS: readonly string[] = Object.freeze([]);

export function formatPlaceholderText(
  text: string,
  acceptWithRightArrow: boolean,
  activeIndex?: number,
  total?: number,
): string {
  const acceptHint = acceptWithRightArrow ? "Tab / →" : "Tab";
  if (typeof total === "number" && total > 1) {
    const idx = Math.max(0, Math.min(total - 1, activeIndex ?? 0));
    return `${text}  [${idx + 1}/${total} · ${acceptHint} · Alt+[]]`;
  }
  return `${text}  [${acceptHint}]`;
}

export function isPlaceholderAcceptKey(
  event: KeyEventLike,
  acceptWithRightArrow: boolean,
): boolean {
  const hasModifier = event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
  if (hasModifier || event.isComposing) return false;
  if (event.key === "Tab") return true;
  if (event.key === "ArrowRight" && acceptWithRightArrow) return true;
  return false;
}

export function getPlaceholderCycleDirection(event: KeyEventLike): 1 | -1 | 0 {
  if (!event.altKey || event.shiftKey || event.ctrlKey || event.metaKey || event.isComposing) {
    return 0;
  }
  if (event.key === "]" || event.code === "BracketRight") return 1;
  if (event.key === "[" || event.code === "BracketLeft") return -1;
  return 0;
}

export function computePillPresentation(params: {
  displayMode: DisplayMode | string;
  sessionDisabled: boolean;
  generating: boolean;
  suggestionCount: number;
  selectedCount: number;
}): PillPresentation {
  const visible = params.displayMode !== "timeline";
  if (params.generating) {
    return { visible, kind: "generating", count: 0 };
  }
  if (params.selectedCount > 0) {
    return { visible, kind: "selected", count: params.selectedCount };
  }
  if (params.sessionDisabled) {
    return { visible, kind: "paused", count: 0 };
  }
  if (params.suggestionCount > 0) {
    return { visible, kind: "ready", count: params.suggestionCount };
  }
  return { visible, kind: "idle", count: 0 };
}

interface AgentSelection {
  turnKey: string;
  ids: readonly string[];
}

export function createPredictionStore(): PredictionStore {
  const byAgent = new Map<string, PlaceholderEntry>();
  const selectionByAgent = new Map<string, AgentSelection>();
  const previousDraftByAgent = new Map<string, string>();
  const generatingAgents = new Set<string>();
  const listeners = new Set<() => void>();
  let compact = false;
  let placeholderEnabled = true;
  let acceptWithRightArrow = true;

  function notify(): void {
    for (const listener of listeners) listener();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get(agentId) {
      return byAgent.get(agentId);
    },
    entries() {
      return byAgent;
    },
    isCompact() {
      return compact;
    },
    setCompact(next) {
      if (compact === next) return;
      compact = next;
      notify();
    },
    setPlaceholderEnabled(next) {
      if (placeholderEnabled === next) return;
      placeholderEnabled = next;
      notify();
    },
    isPlaceholderEnabled() {
      return placeholderEnabled;
    },
    setAcceptWithRightArrow(next) {
      if (acceptWithRightArrow === next) return;
      acceptWithRightArrow = next;
      notify();
    },
    isAcceptWithRightArrow() {
      return acceptWithRightArrow;
    },
    offer(agentId, textOrCandidates, turnKey) {
      const rawList =
        typeof textOrCandidates === "string" ? [textOrCandidates] : textOrCandidates;
      const candidates = rawList.map((s) => s.trim()).filter(Boolean);
      if (candidates.length === 0) {
        if (byAgent.delete(agentId)) notify();
        return;
      }

      const existing = byAgent.get(agentId);
      const sameCandidates =
        existing !== undefined &&
        existing.turnKey === turnKey &&
        existing.candidates.length === candidates.length &&
        existing.candidates.every((item, i) => item === candidates[i]);
      if (sameCandidates) return;

      const activeIndex =
        existing && existing.turnKey === turnKey
          ? Math.max(0, Math.min(candidates.length - 1, existing.activeIndex))
          : 0;
      byAgent.set(agentId, {
        text: candidates[activeIndex]!,
        candidates,
        activeIndex,
        turnKey,
        composer: existing?.composer ?? "pending",
      });
      notify();
    },
    cycle(agentId, delta) {
      const existing = byAgent.get(agentId);
      if (!existing || existing.candidates.length <= 1) return existing;
      const len = existing.candidates.length;
      const nextIndex = (existing.activeIndex + delta + len) % len;
      const next: PlaceholderEntry = {
        ...existing,
        activeIndex: nextIndex,
        text: existing.candidates[nextIndex]!,
      };
      byAgent.set(agentId, next);
      notify();
      return next;
    },
    remove(agentId) {
      if (!byAgent.delete(agentId)) return;
      notify();
    },
    setComposerState(agentId, state) {
      const existing = byAgent.get(agentId);
      if (!existing || existing.composer === state) return;
      byAgent.set(agentId, { ...existing, composer: state });
      notify();
    },
    getSelectedIds(agentId) {
      return selectionByAgent.get(agentId)?.ids ?? EMPTY_IDS;
    },
    toggleSelected(agentId, itemId, turnKey) {
      const existing = selectionByAgent.get(agentId);
      const baseIds = existing && existing.turnKey === turnKey ? existing.ids : EMPTY_IDS;
      const nextIds = baseIds.includes(itemId)
        ? baseIds.filter((id) => id !== itemId)
        : [...baseIds, itemId];
      if (nextIds.length === 0) {
        if (!selectionByAgent.delete(agentId)) return;
      } else {
        selectionByAgent.set(agentId, { turnKey, ids: nextIds });
      }
      notify();
    },
    clearSelected(agentId) {
      if (!selectionByAgent.delete(agentId)) return;
      notify();
    },
    syncTurnSelection(agentId, turnKey, validIds) {
      const existing = selectionByAgent.get(agentId);
      if (!existing) return;
      if (!turnKey || existing.turnKey !== turnKey) {
        selectionByAgent.delete(agentId);
        notify();
        return;
      }
      if (!validIds) return;
      const allowed = new Set(validIds);
      const filtered = existing.ids.filter((id) => allowed.has(id));
      if (filtered.length === existing.ids.length) return;
      if (filtered.length === 0) {
        selectionByAgent.delete(agentId);
      } else {
        selectionByAgent.set(agentId, { turnKey, ids: filtered });
      }
      notify();
    },
    getPreviousDraft(agentId) {
      return previousDraftByAgent.get(agentId) ?? null;
    },
    setPreviousDraft(agentId, draft) {
      const current = previousDraftByAgent.get(agentId) ?? null;
      if (draft === null) {
        if (current === null) return;
        previousDraftByAgent.delete(agentId);
        notify();
        return;
      }
      if (current === draft) return;
      previousDraftByAgent.set(agentId, draft);
      notify();
    },
    isGenerating(agentId) {
      return generatingAgents.has(agentId);
    },
    setGenerating(agentId, generating) {
      const had = generatingAgents.has(agentId);
      if (had === generating) return;
      if (generating) generatingAgents.add(agentId);
      else generatingAgents.delete(agentId);
      notify();
    },
    clearAgentState(agentId) {
      let changed = false;
      if (byAgent.delete(agentId)) changed = true;
      if (selectionByAgent.delete(agentId)) changed = true;
      if (previousDraftByAgent.delete(agentId)) changed = true;
      if (generatingAgents.delete(agentId)) changed = true;
      if (changed) notify();
    },
  };
}
