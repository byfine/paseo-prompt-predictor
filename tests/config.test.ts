import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  loadConfig,
  normalizeApiBaseUrl,
  resolveApiKeyForProfile,
  saveConfigUpdate,
} from "../server/config";

test("normalizeApiBaseUrl enforces https for remote hosts and allows loopback http", () => {
  assert.equal(normalizeApiBaseUrl("https://api.deepseek.com/v1/"), "https://api.deepseek.com/v1");
  assert.equal(normalizeApiBaseUrl("http://127.0.0.1:3425/v1/"), "http://127.0.0.1:3425/v1");
  assert.equal(normalizeApiBaseUrl("http://localhost:11434/v1"), "http://localhost:11434/v1");
  assert.equal(normalizeApiBaseUrl("http://evil.example.com/v1"), "");
  assert.equal(normalizeApiBaseUrl("https://user:pass@api.deepseek.com/v1"), "");
});

test("API keys are strictly scoped per backend + baseUrl", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-pred-cfg-"));
  const cfgPath = path.join(tmpDir, "config.json");
  try {
    saveConfigUpdate(
      {
        backend: "xiaomi-mimo",
        apiProfileUpdate: {
          backend: "xiaomi-mimo",
          baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
          model: "mimo-v2.6-flash",
          apiKey: "tp-secret-token-plan-1234",
        },
      },
      cfgPath,
    );

    const cfg1 = loadConfig(cfgPath);
    assert.equal(resolveApiKeyForProfile(cfg1, "xiaomi-mimo"), "tp-secret-token-plan-1234");
    assert.equal(
      resolveApiKeyForProfile(cfg1, "xiaomi-mimo", "https://api.xiaomimimo.com/v1"),
      "",
    );

    // Switching baseUrl must not leak the tp- key to another endpoint
    const pub2 = saveConfigUpdate(
      {
        apiProfileUpdate: {
          backend: "xiaomi-mimo",
          baseUrl: "https://api.xiaomimimo.com/v1",
        },
      },
      cfgPath,
    );
    assert.equal(pub2.apiProfiles["xiaomi-mimo"].hasApiKey, false);

    // Switching back restores the bound key
    const pub3 = saveConfigUpdate(
      {
        apiProfileUpdate: {
          backend: "xiaomi-mimo",
          baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
        },
      },
      cfgPath,
    );
    assert.equal(pub3.apiProfiles["xiaomi-mimo"].hasApiKey, true);
    assert.equal(pub3.apiProfiles["xiaomi-mimo"].apiKeyPreview, "tp-s••••1234");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("acceptWithRightArrow defaults to true and persists toggle updates", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-pred-arrow-"));
  const cfgPath = path.join(tmpDir, "config.json");
  try {
    const initial = loadConfig(cfgPath);
    assert.equal(initial.acceptWithRightArrow, true);

    const disabled = saveConfigUpdate({ acceptWithRightArrow: false }, cfgPath);
    assert.equal(disabled.acceptWithRightArrow, false);
    assert.equal(loadConfig(cfgPath).acceptWithRightArrow, false);

    const reenabled = saveConfigUpdate({ acceptWithRightArrow: true }, cfgPath);
    assert.equal(reenabled.acceptWithRightArrow, true);
    assert.equal(loadConfig(cfgPath).acceptWithRightArrow, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("timelineStyle defaults to chips and persists updates cleanly", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-pred-style-"));
  const cfgPath = path.join(tmpDir, "config.json");
  try {
    const initial = loadConfig(cfgPath);
    assert.equal(initial.timelineStyle, "chips");

    const cards = saveConfigUpdate({ timelineStyle: "cards" }, cfgPath);
    assert.equal(cards.timelineStyle, "cards");
    assert.equal(loadConfig(cfgPath).timelineStyle, "cards");

    const chips = saveConfigUpdate({ timelineStyle: "chips" }, cfgPath);
    assert.equal(chips.timelineStyle, "chips");
    assert.equal(loadConfig(cfgPath).timelineStyle, "chips");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
