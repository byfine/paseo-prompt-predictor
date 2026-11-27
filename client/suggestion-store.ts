export type ComposerReachState = "pending" | "shown" | "unavailable";

export interface PlaceholderEntry {
  text: string;
  turnKey: string;
  composer: ComposerReachState;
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
  offer(agentId: string, text: string, turnKey: string): void;
  remove(agentId: string): void;
  setComposerState(agentId: string, state: ComposerReachState): void;
}

export interface KeyEventLike {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
}

export function formatPlaceholderText(text: string, acceptWithRightArrow: boolean): string {
  const hint = acceptWithRightArrow ? "[Tab / →]" : "[Tab]";
  return `${text}  ${hint}`;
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

export function createPredictionStore(): PredictionStore {
  const byAgent = new Map<string, PlaceholderEntry>();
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
    offer(agentId, text, turnKey) {
      const existing = byAgent.get(agentId);
      if (existing && existing.text === text && existing.turnKey === turnKey) return;
      byAgent.set(agentId, {
        text,
        turnKey,
        composer: existing?.composer ?? "pending",
      });
      notify();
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
  };
}
