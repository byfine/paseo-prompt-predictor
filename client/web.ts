import { Platform } from "react-native";
import {
  type PlaceholderEntry,
  type PredictionStore,
  formatPlaceholderText,
  getPlaceholderCycleDirection,
  isPlaceholderAcceptKey,
} from "./suggestion-store";

/*
 * Desktop & web composer ghost placeholder bridge (inspired by 961853266hyt/prompt-suggestions).
 * Shows the #1 predicted prompt as a muted placeholder inside Paseo's composer textarea and
 * accepts it with Tab (or Right Arrow when enabled) when the box is empty.
 * Keeping the entry in the store while the turn is idle ensures that clearing typed text
 * immediately restores the placeholder for re-acceptance.
 * Safely no-ops on native iOS/Android or compact view.
 */

const COMPOSER_INPUT_SELECTOR = "textarea[data-composer-input]";

interface ComposerField {
  value: string;
  readonly isConnected: boolean;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  setSelectionRange(start: number, end: number): void;
  dispatchEvent(event: object): boolean;
}
interface KeyDownEvent {
  key: string;
  code?: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  target: unknown;
  preventDefault(): void;
  stopImmediatePropagation(): void;
}
interface InputLikeEvent {
  target: unknown;
}
declare const document: {
  body: object;
  querySelectorAll(selector: string): ArrayLike<ComposerField>;
  addEventListener(type: "keydown", listener: (event: KeyDownEvent) => void, capture: boolean): void;
  addEventListener(type: "input", listener: (event: InputLikeEvent) => void, capture: boolean): void;
  removeEventListener(type: "keydown", listener: (event: KeyDownEvent) => void, capture: boolean): void;
  removeEventListener(type: "input", listener: (event: InputLikeEvent) => void, capture: boolean): void;
};
declare const MutationObserver: new (callback: () => void) => {
  observe(
    target: object,
    options: { childList: boolean; subtree: boolean; attributes: boolean; attributeFilter: string[] },
  ): void;
  disconnect(): void;
};
declare const InputEvent: new (type: "input", init: { bubbles: boolean }) => object;
declare function requestAnimationFrame(callback: () => void): number;
declare function cancelAnimationFrame(handle: number): void;

export const isComposerBridgeSupported = Platform.OS === "web";

interface OwnedPlaceholder {
  original: string | null;
  applied: string;
}

export function startComposerBridge(store: PredictionStore): () => void {
  if (!isComposerBridgeSupported) return () => {};

  const owned = new Map<ComposerField, OwnedPlaceholder>();
  let frame: number | null = null;

  function schedule(): void {
    if (frame === null) frame = requestAnimationFrame(sync);
  }

  function sync(): void {
    frame = null;
    if (store.isCompact() || !store.isPlaceholderEnabled()) {
      for (const field of Array.from(owned.keys())) restorePlaceholder(field);
      return;
    }
    const reached = new Set<string>();
    for (const field of Array.from(document.querySelectorAll(COMPOSER_INPUT_SELECTOR))) {
      const agentId = agentIdOf(field);
      const entry = agentId ? store.get(agentId) : undefined;
      if (agentId && entry) {
        showPlaceholder(
          field,
          formatPlaceholderText(
            entry.text,
            store.isAcceptWithRightArrow(),
            entry.activeIndex,
            entry.candidates.length,
          ),
        );
        reached.add(agentId);
      } else {
        restorePlaceholder(field);
      }
    }
    for (const field of owned.keys()) {
      if (!field.isConnected) owned.delete(field);
    }
    for (const agentId of store.entries().keys()) {
      store.setComposerState(agentId, reached.has(agentId) ? "shown" : "unavailable");
    }
  }

  function showPlaceholder(field: ComposerField, text: string): void {
    const current = field.getAttribute("placeholder");
    if (current === text) return;
    const ownership = owned.get(field);
    const original = ownership && current === ownership.applied ? ownership.original : current;
    owned.set(field, { original, applied: text });
    field.setAttribute("placeholder", text);
  }

  function restorePlaceholder(field: ComposerField): void {
    const ownership = owned.get(field);
    if (!ownership) return;
    owned.delete(field);
    if (field.getAttribute("placeholder") !== ownership.applied) return;
    if (ownership.original === null) field.removeAttribute("placeholder");
    else field.setAttribute("placeholder", ownership.original);
  }

  function onKeyDown(event: KeyDownEvent): void {
    if (!store.isPlaceholderEnabled() || store.isCompact()) return;

    const cycleDir = getPlaceholderCycleDirection(event);
    if (cycleDir !== 0) {
      const targetEntry = acceptableEntry(event.target);
      if (!targetEntry || targetEntry.entry.candidates.length <= 1) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      store.cycle(targetEntry.agentId, cycleDir);
      return;
    }

    if (!isPlaceholderAcceptKey(event, store.isAcceptWithRightArrow())) return;
    const accepted = acceptableEntry(event.target);
    if (!accepted) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const { field, entry } = accepted;
    setNativeValue(field, entry.text);
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    field.setSelectionRange(entry.text.length, entry.text.length);
  }

  function acceptableEntry(
    target: unknown,
  ): { field: ComposerField; agentId: string; entry: PlaceholderEntry } | null {
    const field = asComposerField(target);
    if (!field || field.value.length > 0) return null;
    const agentId = agentIdOf(field);
    const entry = agentId ? store.get(agentId) : undefined;
    return agentId && entry ? { field, agentId, entry } : null;
  }

  function onInput(event: InputLikeEvent): void {
    const field = asComposerField(event.target);
    if (!field) return;
    if (field.value.length === 0) {
      schedule();
    }
  }

  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["placeholder"],
  });
  const unsubscribe = store.subscribe(schedule);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("input", onInput, true);
  schedule();

  return () => {
    unsubscribe();
    observer.disconnect();
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("input", onInput, true);
    if (frame !== null) cancelAnimationFrame(frame);
    for (const field of Array.from(owned.keys())) restorePlaceholder(field);
  };
}

function asComposerField(target: unknown): ComposerField | null {
  if (typeof target !== "object" || target === null) return null;
  const matches = (target as { matches?: unknown }).matches;
  if (typeof matches !== "function") return null;
  return matches.call(target, COMPOSER_INPUT_SELECTOR) === true ? (target as ComposerField) : null;
}

interface FiberLike {
  return: FiberLike | null;
  alternate: FiberLike | null;
  memoizedProps: Record<string, unknown> | null;
}

function agentIdOf(field: ComposerField): string | null {
  const key = Object.keys(field).find((name) => name.startsWith("__reactFiber$"));
  if (!key) return null;
  let node = (field as unknown as Record<string, FiberLike | null>)[key] ?? null;
  for (; node; node = node.return) {
    const props = node.memoizedProps;
    if (!props || typeof props.agentId !== "string" || !("workspaceId" in props)) continue;
    const alternate = node.alternate?.memoizedProps;
    if (alternate && alternate.agentId !== props.agentId) return null;
    return props.agentId;
  }
  return null;
}

function setNativeValue(field: ComposerField, value: string): void {
  let prototype = Object.getPrototypeOf(field) as object | null;
  while (prototype) {
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (setter) {
      setter.call(field, value);
      return;
    }
    prototype = Object.getPrototypeOf(prototype) as object | null;
  }
  field.value = value;
}
