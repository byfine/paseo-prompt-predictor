# 提示词预测 (Prompt Predictor)

每轮 Agent 回复完成后自动预测你下一步最可能发送的提示词，并支持一键优化当前输入框草稿。

## 工作方式

在桌面端与网页端，首条预测会显示在空输入框的灰色占位符中，按 Tab 即可一键采纳；同时输入框上方提供「预测」胶囊弹窗，可查看 1–4 条候选、点击填入或直接发送、换一批、优化草稿与撤销、暂停当前会话自动预测，以及快速进入设置。移动端可通过「预测」弹窗或可选消息流卡片使用。

## 配置说明

在「设置 → 插件 → 提示词预测」中可自由切换预测后端：

- Gemini Antigravity (ACP Thin Client)：严格遵循薄客户端模式，直接通过官方 `agy acp --disable-telemetry` JSON-RPC 通信，绝不调用 `agy -p`，不注入自定义系统提示词或 MCP/工具，遇到工具权限请求立即拒绝，并在结束时清理进程组。需要本机已安装并登录 `agy >= 1.5.15`。
- Codex CLI：使用 `codex exec --ephemeral --sandbox read-only --ignore-rules` 在临时空目录运行。
- Claude Code CLI：使用 `claude -p` 无工具、无 MCP、无钩子、无 CLAUDE.md、无历史持久化模式运行。
- 直连 HTTP API：内置 DeepSeek 官方、小米 MiMo Token Plan / 标准 API、Command Code Go / Provider API，以及自定义 OpenAI / Anthropic 兼容端点预设，支持拉取模型列表与一键测试。

## 数据与安全

配置与 API Key 仅保存于宿主机 `~/.paseo/plugin-data/paseo-prompt-predictor/config.json`（权限 `0600`），且密钥按「后端 + Base URL」隔离绑定；远程 API 强制要求 HTTPS 并禁止重定向。
