import assert from "node:assert/strict";
import test from "node:test";
import {
  computePillPresentation,
  createPredictionStore,
  formatPlaceholderText,
  getPlaceholderCycleDirection,
  isPlaceholderAcceptKey,
} from "../client/suggestion-store";

const baseKey = {
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  isComposing: false,
};

test("isPlaceholderAcceptKey handles Tab and optional ArrowRight cleanly", () => {
  assert.equal(isPlaceholderAcceptKey({ ...baseKey, key: "Tab" }, false), true);
  assert.equal(isPlaceholderAcceptKey({ ...baseKey, key: "Tab" }, true), true);

  assert.equal(isPlaceholderAcceptKey({ ...baseKey, key: "ArrowRight" }, true), true);
  assert.equal(isPlaceholderAcceptKey({ ...baseKey, key: "ArrowRight" }, false), false);

  // Modifiers and IME composition must never trigger acceptance
  assert.equal(
    isPlaceholderAcceptKey({ ...baseKey, key: "ArrowRight", shiftKey: true }, true),
    false,
  );
  assert.equal(
    isPlaceholderAcceptKey({ ...baseKey, key: "ArrowRight", metaKey: true }, true),
    false,
  );
  assert.equal(
    isPlaceholderAcceptKey({ ...baseKey, key: "ArrowRight", isComposing: true }, true),
    false,
  );
  assert.equal(isPlaceholderAcceptKey({ ...baseKey, key: "Enter" }, true), false);
});

test("formatPlaceholderText reflects right-arrow setting and multi-candidate index", () => {
  assert.equal(formatPlaceholderText("Run unit tests", true), "Run unit tests  [Tab / →]");
  assert.equal(formatPlaceholderText("Run unit tests", false), "Run unit tests  [Tab]");
  assert.equal(
    formatPlaceholderText("Run unit tests", true, 0, 1),
    "Run unit tests  [Tab / →]",
  );
  assert.equal(
    formatPlaceholderText("Run unit tests", true, 1, 3),
    "Run unit tests  [2/3 · Tab / → · Alt+[]]",
  );
  assert.equal(
    formatPlaceholderText("Run unit tests", false, 2, 3),
    "Run unit tests  [3/3 · Tab · Alt+[]]",
  );
});

test("getPlaceholderCycleDirection handles Alt+[/] and macOS Option code fallback", () => {
  assert.equal(getPlaceholderCycleDirection({ ...baseKey, key: "]", altKey: true }), 1);
  assert.equal(getPlaceholderCycleDirection({ ...baseKey, key: "[", altKey: true }), -1);
  // macOS Option+[/] produces smart quotes as key while preserving physical code
  assert.equal(
    getPlaceholderCycleDirection({ ...baseKey, key: "‘", code: "BracketRight", altKey: true }),
    1,
  );
  assert.equal(
    getPlaceholderCycleDirection({ ...baseKey, key: "“", code: "BracketLeft", altKey: true }),
    -1,
  );

  // Without Alt, with extra modifiers, or during IME composition -> 0
  assert.equal(getPlaceholderCycleDirection({ ...baseKey, key: "]" }), 0);
  assert.equal(
    getPlaceholderCycleDirection({ ...baseKey, key: "]", altKey: true, ctrlKey: true }),
    0,
  );
  assert.equal(
    getPlaceholderCycleDirection({ ...baseKey, key: "]", altKey: true, shiftKey: true }),
    0,
  );
  assert.equal(
    getPlaceholderCycleDirection({ ...baseKey, key: "]", altKey: true, isComposing: true }),
    0,
  );
});

test("prediction store cycles multi-candidate placeholders with wraparound and turn reset", () => {
  const store = createPredictionStore();
  store.offer("agent-1", ["First prompt", "Second prompt", "Third prompt"], "turn-1");
  assert.equal(store.get("agent-1")?.text, "First prompt");
  assert.equal(store.get("agent-1")?.activeIndex, 0);
  assert.equal(store.get("agent-1")?.candidates.length, 3);

  store.cycle("agent-1", 1);
  assert.equal(store.get("agent-1")?.text, "Second prompt");
  assert.equal(store.get("agent-1")?.activeIndex, 1);

  // Re-offering identical candidates on the same turn keeps current activeIndex
  store.offer("agent-1", ["First prompt", "Second prompt", "Third prompt"], "turn-1");
  assert.equal(store.get("agent-1")?.activeIndex, 1);

  // Cycle forward past end wraps to 0
  store.cycle("agent-1", 1);
  assert.equal(store.get("agent-1")?.text, "Third prompt");
  store.cycle("agent-1", 1);
  assert.equal(store.get("agent-1")?.text, "First prompt");

  // Cycle backward wraps to last
  store.cycle("agent-1", -1);
  assert.equal(store.get("agent-1")?.text, "Third prompt");
  assert.equal(store.get("agent-1")?.activeIndex, 2);

  // New turn resets activeIndex to 0
  store.offer("agent-1", ["Next turn A", "Next turn B"], "turn-2");
  assert.equal(store.get("agent-1")?.text, "Next turn A");
  assert.equal(store.get("agent-1")?.activeIndex, 0);
});

test("prediction store toggles acceptWithRightArrow and notifies listeners", () => {
  const store = createPredictionStore();
  let notifications = 0;
  const unsub = store.subscribe(() => {
    notifications += 1;
  });

  assert.equal(store.isAcceptWithRightArrow(), true);
  store.setAcceptWithRightArrow(true);
  assert.equal(notifications, 0);

  store.setAcceptWithRightArrow(false);
  assert.equal(store.isAcceptWithRightArrow(), false);
  assert.equal(notifications, 1);

  store.offer("agent-1", "Run tests", "turn-1");
  assert.equal(store.get("agent-1")?.text, "Run tests");
  assert.equal(notifications, 2);

  unsub();
});

test("prediction store manages per-agent multi-select queue bound to turnKey", () => {
  const store = createPredictionStore();
  const emptyRef = store.getSelectedIds("agent-1");
  assert.deepEqual(emptyRef, []);

  // Order follows user selection order
  store.toggleSelected("agent-1", "pred-2", "turn-1");
  store.toggleSelected("agent-1", "pred-1", "turn-1");
  assert.deepEqual(store.getSelectedIds("agent-1"), ["pred-2", "pred-1"]);

  // Untoggling removes only that item
  store.toggleSelected("agent-1", "pred-2", "turn-1");
  assert.deepEqual(store.getSelectedIds("agent-1"), ["pred-1"]);

  // Pruning removes vanished IDs on the same turn
  store.syncTurnSelection("agent-1", "turn-1", ["pred-1", "pred-3"]);
  assert.deepEqual(store.getSelectedIds("agent-1"), ["pred-1"]);
  store.syncTurnSelection("agent-1", "turn-1", ["pred-3"]);
  assert.deepEqual(store.getSelectedIds("agent-1"), []);

  // Changing turnKey resets stale selections automatically
  store.toggleSelected("agent-1", "pred-1", "turn-1");
  store.syncTurnSelection("agent-1", "turn-2", ["pred-1"]);
  assert.deepEqual(store.getSelectedIds("agent-1"), []);
});

test("prediction store tracks previousDraft, generating state, and clears agent state", () => {
  const store = createPredictionStore();
  assert.equal(store.getPreviousDraft("agent-1"), null);
  assert.equal(store.isGenerating("agent-1"), false);

  store.setPreviousDraft("agent-1", "rough draft");
  store.setGenerating("agent-1", true);
  store.toggleSelected("agent-1", "pred-1", "turn-1");
  store.offer("agent-1", "Run tests", "turn-1");

  assert.equal(store.getPreviousDraft("agent-1"), "rough draft");
  assert.equal(store.isGenerating("agent-1"), true);

  store.clearAgentState("agent-1");
  assert.equal(store.get("agent-1"), undefined);
  assert.equal(store.getPreviousDraft("agent-1"), null);
  assert.equal(store.isGenerating("agent-1"), false);
  assert.deepEqual(store.getSelectedIds("agent-1"), []);
});

test("computePillPresentation prioritizes states and hides pill in timeline-only mode", () => {
  assert.deepEqual(
    computePillPresentation({
      displayMode: "timeline",
      sessionDisabled: false,
      generating: false,
      suggestionCount: 3,
      selectedCount: 1,
    }),
    { visible: false, kind: "selected", count: 1 },
  );

  assert.deepEqual(
    computePillPresentation({
      displayMode: "both",
      sessionDisabled: false,
      generating: true,
      suggestionCount: 3,
      selectedCount: 2,
    }),
    { visible: true, kind: "generating", count: 0 },
  );

  assert.deepEqual(
    computePillPresentation({
      displayMode: "both",
      sessionDisabled: false,
      generating: false,
      suggestionCount: 3,
      selectedCount: 2,
    }),
    { visible: true, kind: "selected", count: 2 },
  );

  assert.deepEqual(
    computePillPresentation({
      displayMode: "pill",
      sessionDisabled: true,
      generating: false,
      suggestionCount: 3,
      selectedCount: 0,
    }),
    { visible: true, kind: "paused", count: 0 },
  );

  assert.deepEqual(
    computePillPresentation({
      displayMode: "both",
      sessionDisabled: false,
      generating: false,
      suggestionCount: 3,
      selectedCount: 0,
    }),
    { visible: true, kind: "ready", count: 3 },
  );

  assert.deepEqual(
    computePillPresentation({
      displayMode: "both",
      sessionDisabled: false,
      generating: false,
      suggestionCount: 0,
      selectedCount: 0,
    }),
    { visible: true, kind: "idle", count: 0 },
  );
});
