import assert from "node:assert/strict";
import test from "node:test";
import { buildMergePromptPair } from "../server/parser";
import { appendPromptToDraft, composeMergedPrompt } from "../shared/merge";

test("composeMergedPrompt handles empty, single, and multiple single-line prompts", () => {
  assert.equal(composeMergedPrompt([]), "");
  assert.equal(composeMergedPrompt(["   ", ""]), "");
  assert.equal(composeMergedPrompt(["Run unit tests"]), "Run unit tests");

  assert.equal(
    composeMergedPrompt(["补全单元测试", "跑一下 typecheck"]),
    "1. 补全单元测试\n2. 跑一下 typecheck",
  );
});

test("composeMergedPrompt includes draft at the end and deduplicates case-insensitively", () => {
  assert.equal(
    composeMergedPrompt(
      ["Add unit tests", "add unit tests", "Update README"],
      "Keep public API unchanged",
    ),
    "1. Add unit tests\n2. Update README\n3. Keep public API unchanged",
  );

  assert.equal(
    composeMergedPrompt(["Run tests"], "run tests"),
    "Run tests",
  );
});

test("composeMergedPrompt falls back to paragraph separation for multiline or pre-numbered parts", () => {
  assert.equal(
    composeMergedPrompt(["Fix login validation"], "Line 1\nLine 2"),
    "Fix login validation\n\nLine 1\nLine 2",
  );

  assert.equal(
    composeMergedPrompt(["1. Check edge cases", "Update docs"]),
    "1. Check edge cases\n\nUpdate docs",
  );
});

test("appendPromptToDraft appends cleanly without wiping existing draft", () => {
  assert.equal(appendPromptToDraft("", "Run tests"), "Run tests");
  assert.equal(appendPromptToDraft("Keep API stable", ""), "Keep API stable");
  assert.equal(
    appendPromptToDraft("Keep API stable", "Run unit tests"),
    "Keep API stable\n\nRun unit tests",
  );
  assert.equal(
    appendPromptToDraft("Run unit tests", "run unit tests"),
    "Run unit tests",
  );
});

test("buildMergePromptPair includes selected prompts, optional draft, and language rule", () => {
  const zh = buildMergePromptPair({
    prompts: ["补全单测", "更新文档"],
    draft: "不要改公共类型签名",
    recentTranscript: "Assistant: 已完成重构。",
    gitSummary: "M src/index.ts",
    lang: "zh",
  });
  assert.match(zh.systemPrompt, /Simplified Chinese/);
  assert.match(zh.systemPrompt, /Do NOT call any tools/);
  assert.match(zh.userPrompt, /1\. 补全单测\n2\. 更新文档/);
  assert.match(zh.userPrompt, /DEVELOPER DRAFT \/ EXTRA NOTE:\n不要改公共类型签名/);
  assert.match(zh.userPrompt, /GIT STATUS:\nM src\/index\.ts/);

  const en = buildMergePromptPair({
    prompts: ["Run tests"],
    recentTranscript: "",
    gitSummary: "",
    lang: "en",
  });
  assert.match(en.systemPrompt, /natural English/);
  assert.doesNotMatch(en.userPrompt, /DEVELOPER DRAFT/);
});
