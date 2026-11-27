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
  offer(agentId: string, text: string, turnKey: string): void;
  remove(agentId: string): void;
  setComposerState(agentId: string, state: ComposerReachState): void;
}

export function createPredictionStore(): PredictionStore {
  const byAgent = new Map<string, PlaceholderEntry>();
  const listeners = new Set<() => void>();
  let compact = false;
  let placeholderEnabled = true;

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
