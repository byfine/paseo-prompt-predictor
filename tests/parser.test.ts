import assert from "node:assert/strict";
import test from "node:test";
import { normalizePromptText, parsePredictionsFromModel } from "../server/parser";

test("parsePredictionsFromModel parses structured JSON suggestions", () => {
  const raw = JSON.stringify({
    suggestions: [
      { label: "补全单测", prompt: "给 login.ts 补全单元测试并跑一遍", reason: "刚改完校验逻辑" },
      { label: "查看 diff", prompt: "查看当前 git diff 确认改动范围", reason: "提交前检查" },
    ],
  });
  const items = parsePredictionsFromModel(raw, 3);
  assert.equal(items.length, 2);
  assert.equal(items[0]?.label, "补全单测");
  assert.equal(items[0]?.prompt, "给 login.ts 补全单元测试并跑一遍");
  assert.equal(items[1]?.id, "pred-2");
});

test("parsePredictionsFromModel strips code fences and extracts embedded JSON", () => {
  const raw = '```json\n{"suggestions":[{"label":"Run tests","prompt":"Run npm test now"}]}\n```';
  const items = parsePredictionsFromModel(raw, 2);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.prompt, "Run npm test now");
});

test("parsePredictionsFromModel falls back to plain lines and filters agent voice", () => {
  const raw = "I'll run the tests now\n- Run npm run typecheck\n- Commit the changes";
  const items = parsePredictionsFromModel(raw, 3);
  assert.equal(items.length, 2);
  assert.equal(items[0]?.prompt, "Run npm run typecheck");
  assert.equal(items[1]?.prompt, "Commit the changes");
});

test("normalizePromptText rejects empty, none, and assistant voice", () => {
  assert.equal(normalizePromptText("none"), null);
  assert.equal(normalizePromptText("无"), null);
  assert.equal(normalizePromptText("我来帮你修改这个文件"), null);
  assert.equal(normalizePromptText("Let me fix that for you"), null);
  assert.equal(normalizePromptText('建议：「继续跑测试」'), "继续跑测试");
});
