# paseo-prompt-predictor

**English** | [简体中文](./README.zh-CN.md)

A [Paseo](https://paseo.sh) plugin that predicts your next follow-up prompt after every completed agent turn and lets you optimize rough prompt drafts — with free choice between local CLI providers and fast direct HTTP APIs.

## Features

- **Desktop Ghost Placeholder (`Tab` to accept) + Composer Pill (`✨ Predict`)**:
  - On desktop and web, the #1 predicted prompt appears as a muted placeholder inside an empty composer box — press `Tab` to accept and edit or send.
  - Click the compact **✨ Predict** pill beside any agent's composer to view 1–4 predicted follow-ups, fill or send in one click (`↵`), refresh (`↻`), optimize your current draft with **Undo**, pause auto-prediction per session, or open Settings.
  - Also supports `/predict`, `/enhance <draft>`, Command Center (`⌘K`), and an optional timeline card.
- **Selectable Prediction Backends**:
  - **Local CLI Providers** (reuses existing CLI login, no extra API key):
    - **Gemini Antigravity (ACP Thin Client)** — talks directly to `agy acp --disable-telemetry` over official JSON-RPC stdio in strict thin-client mode.
    - **Codex CLI** — runs `codex exec --ephemeral --sandbox read-only --ignore-rules` with configurable reasoning effort (`low` by default).
    - **Claude Code CLI** — runs `claude -p` with tools, MCP servers, hooks, `CLAUDE.md`, and session persistence disabled (`haiku` by default).
  - **Direct HTTP APIs** (fast ~0.5–2s, tool-free, per-endpoint key binding):
    - **DeepSeek Official API** (`https://api.deepseek.com/v1` and `/anthropic`)
    - **Xiaomi MiMo Token Plan & API** (`token-plan-cn/sgp/ams.xiaomimimo.com/v1`, `/anthropic`, and `api.xiaomimimo.com/v1`)
    - **Command Code Provider / Go Compatible API** (`https://api.commandcode.ai/provider/v1` with automatic `/messages` vs `/chat/completions` routing, custom local gateway support, live `/models` discovery, and optional `~/.commandcode/auth.json` reuse)
    - **Custom OpenAI / Anthropic Compatible API** (presets for OpenGateway, OpenAI, OpenRouter, Ollama, or any custom endpoint)
- **Lean Context Window**: Never sends full chat history or tool outputs. Reads at most the last 50 timeline items, compresses each tool call to a single `Tool: name (status)` line, clips long messages to 1,500 chars (head + tail), and hard-caps the transcript at 6,000 chars.

## Antigravity ACP Thin Client Safety

Inspired by [robbin/paseo-antigravity](https://github.com/robbin/paseo-antigravity) and Google's Antigravity ACP guidelines:

1. **Never calls `agy -p`** headless CLI mode in background loops.
2. **Never injects custom `systemPrompt`** (`_meta.antigravity.systemPrompt`) or custom MCP/tool definitions (`mcpServers: []`).
3. **Never modifies `GEMINI_HOME`, `SSH_*`, `BROWSER`** or reads private OAuth/SQLite databases.
4. **Immediately rejects any `session/request_permission`** so no tool ever runs.
5. **Reaps POSIX process groups cleanly** (`SIGTERM` → grace → `SIGKILL`).
6. Requires `agy >= 1.5.15`.

## Installation

### From GitHub

```bash
paseo plugin install github:byfine/paseo-prompt-predictor
```

### From a Local Clone

```bash
git clone https://github.com/byfine/paseo-prompt-predictor.git
cd paseo-prompt-predictor
npm install
paseo plugin install "$(pwd)"
```

## Development

```bash
npm install
npm run typecheck
npm test
paseo plugin reload paseo-prompt-predictor
```

## Acknowledgments

Inspired by:
- [961853266hyt/paseo-plugins (`prompt-suggestions`)](https://github.com/961853266hyt/paseo-plugins/tree/main/plugins/prompt-suggestions)
- [jawn-ha/paseo-next-prompts](https://github.com/jawn-ha/paseo-next-prompts)
- [robbin/paseo-antigravity](https://github.com/robbin/paseo-antigravity)

## License

[MIT](./LICENSE) © byfine
