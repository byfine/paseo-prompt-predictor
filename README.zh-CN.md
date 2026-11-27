# paseo-prompt-predictor（Paseo 提示词预测插件）

[English](./README.md) | **简体中文**

一个用于 [Paseo](https://paseo.sh) 的下一步提示词预测与草稿优化插件，支持自由切换本机服务商 CLI 或直连 HTTP API。

## 核心特性

- **桌面端 Tab 灰色占位采纳 + 输入框胶囊弹窗（`✨ Predict`）**：
  - 桌面端与网页端在空输入框内显示首条灰色预测占位符，按 `Tab` 一键采纳，继续输入自动消失。
  - 点击输入框上方的 **✨ Predict** 胶囊可展开 1–4 条预测候选，支持点击填入、一键发送（`↵`）、换一批（`↻`）、一键优化当前草稿与撤销、单会话暂停开关，以及快捷设置入口。
  - 同时提供 `/predict`、`/enhance <草稿>` 斜杠命令、Command Center（`⌘K`）和可选时间线卡片。
- **自由选择预测后端**：
  - **本机服务商 CLI**（复用已有登录，无需额外 API Key）：
    - **Gemini Antigravity (ACP Thin Client)**：严格采用薄客户端模式，直接通过 `agy acp --disable-telemetry` JSON-RPC 通信，支持动态读取模型列表与思考强度（推荐 `gemini-3.8-flash` + `low`）。
    - **Codex CLI**：`codex exec --ephemeral --sandbox read-only --ignore-rules`，默认 `low` 推理强度提速。
    - **Claude Code CLI**：`claude -p` 禁用工具 / MCP / Hooks / `CLAUDE.md` / 历史持久化，默认 `haiku`。
  - **直连 HTTP API**（响应快 ~0.5–2s、无工具调用、按「后端 + URL」严格隔离密钥）：
    - **DeepSeek 官方 API**：支持 OpenAI 兼容（`https://api.deepseek.com/v1`）与 Anthropic 兼容（`https://api.deepseek.com/anthropic`）。
    - **小米 MiMo Token Plan / 标准 API**：内置中国区 / 新加坡 / 欧洲 Token Plan（`tp-`/`ttp-`）与按量付费（`sk-`）快捷预设，支持 `mimo-v2.6-flash` / `mimo-v2.6-pro` 等模型。
    - **Command Code Go / Provider API**：默认 `https://api.commandcode.ai/provider/v1`，Auto 协议自动分流（Claude 模型走 `/messages`，其余走 `/chat/completions`），支持自定义本地 Go 网关地址、拉取 `/models` 以及可选复用 `~/.commandcode/auth.json`。
    - **自定义 OpenAI / Anthropic 兼容 API**：内置 OpenGateway、OpenAI、OpenRouter、Ollama 快捷预设。
- **低 Token 消耗**：绝不发送全量历史与工具输出正文。仅拉取末尾最多 50 条时间线项，将工具调用压缩为 `Tool: 名称 (状态)` 单行，单条消息截断至 1,500 字符（保留开头 + 尾部结论），整体硬上限 6,000 字符。

## Antigravity ACP Thin Client 防封安全设计

参考 [robbin/paseo-antigravity](https://github.com/robbin/paseo-antigravity) 与 Google Antigravity ACP 规范：

1. **绝不调用 `agy -p`**：只使用官方 `agy acp --disable-telemetry` JSON-RPC 协议（并校验 `agy >= 1.5.15`）。
2. **零系统提示词与工具注入**：`session/new` 仅传空目录与 `mcpServers: []`，不发送 `_meta.antigravity.systemPrompt` 覆盖。
3. **不碰私有凭据**：完全沿用本机 `agy` 登录，不修改 `GEMINI_HOME` / `SSH_*` / `BROWSER`，不读取私有 OAuth / SQLite。
4. **阻断工具执行**：遇到 `session/request_permission` 立即回复拒绝/取消。
5. **进程组回收**：复用薄会话并带空闲/轮次上限，退出时执行 `SIGTERM` → `SIGKILL` POSIX 进程组清理。

## 安装方式

### 从 GitHub 安装

```bash
paseo plugin install github:byfine/paseo-prompt-predictor
```

### 从本地目录安装

```bash
git clone https://github.com/byfine/paseo-prompt-predictor.git
cd paseo-prompt-predictor
npm install
paseo plugin install "$(pwd)"
```

## 本地开发

```bash
npm install
npm run typecheck
npm test
paseo plugin reload paseo-prompt-predictor
```

## 致谢

参考了以下优秀开源项目：
- [961853266hyt/paseo-plugins (`prompt-suggestions`)](https://github.com/961853266hyt/paseo-plugins/tree/main/plugins/prompt-suggestions)
- [jawn-ha/paseo-next-prompts](https://github.com/jawn-ha/paseo-next-prompts)
- [robbin/paseo-antigravity](https://github.com/robbin/paseo-antigravity)

## 开源协议

[MIT](./LICENSE) © byfine
