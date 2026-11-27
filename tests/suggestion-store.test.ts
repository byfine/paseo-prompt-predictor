import assert from "node:assert/strict";
import test from "node:test";
import {
  createPredictionStore,
  formatPlaceholderText,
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

test("formatPlaceholderText reflects right-arrow setting", () => {
  assert.equal(formatPlaceholderText("Run unit tests", true), "Run unit tests  [Tab / →]");
  assert.equal(formatPlaceholderText("Run unit tests", false), "Run unit tests  [Tab]");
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
