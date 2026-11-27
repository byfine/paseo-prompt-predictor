# Prompt Predictor

Prompt Predictor suggests your next message after an agent completes a turn and lets you optimize rough prompt drafts before sending.

## How it works

On desktop and web, the top predicted prompt appears as a muted placeholder inside an empty composer box so you can press Tab to accept it. A compact Predict pill beside the composer opens a popover with up to four candidates, one-click fill or send, refresh, draft optimization with undo, a per-session pause switch, and settings. On compact and mobile screens, suggestions are available from the Predict pill or an optional timeline card.

## Setup

Open Settings > Plugins > Prompt Predictor to choose either a local CLI provider or a direct HTTP API:

- Gemini Antigravity (ACP Thin Client): speaks official `agy acp --disable-telemetry` JSON-RPC over stdio in strict thin-client mode. It never runs `agy -p`, never injects custom system prompts or MCP tools, rejects any tool permission request, and cleans up POSIX process groups cleanly. Requires `agy` 1.5.15 or later signed in on the daemon host.
- Codex CLI: runs `codex exec` with `--ephemeral`, `--sandbox read-only`, and `--ignore-rules` in a temporary directory.
- Claude Code CLI: runs `claude -p` with tools, hooks, MCP servers, CLAUDE.md loading, and session persistence disabled.
- Direct HTTP APIs: built-in presets for DeepSeek official API, Xiaomi MiMo Token Plan and pay-as-you-go API, Command Code Provider / Go compatible API, and custom OpenAI or Anthropic compatible endpoints.

Requires Paseo 0.17.5 or later on macOS, Linux, or Windows.

## Data, settings, and limits

When a turn completes (or when triggered manually with `/predict`), recent conversation messages and a short git status summary are sent to the single backend you configured. Remote API URLs require HTTPS, redirects are blocked, and API keys are stored locally at `~/.paseo/plugin-data/paseo-prompt-predictor/config.json` with mode `0600`, bound strictly to each backend and base URL.
