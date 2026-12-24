# 在本机配置子代理

网页安装遵循 [AI 安装手册](../AI_SETUP.md#3-网页会员)。新配对使用 --pair 和显式 features 清单。省略 features 仅用于兼容旧配置，不代表能力已验证。更改清单后需要更新网页脚本。

## 首选流程

在终端执行以下命令。Windows 使用 PowerShell。macOS 也可在 Finder 打开 [setup.command](../scripts/setup.command)。

```sh
node "$HOME/.agents/skills/agent-router/scripts/engine/agent.mjs" setup
```

使用新的英文别名，输入服务端基础地址和准确模型 ID。向导不会发起推理请求。Windows 和 Linux 的远程服务使用 env，macOS 默认使用 keychain，最后由 macOS 的 security 命令在本机提示输入密钥。不要把真实密钥发送到聊天、网页、命令参数、JSON、日志或源码。配置保存在 ~/.config/agent-router/profiles.json，密钥条目按协议、基础地址和别名区分。macOS 钥匙串更换密钥时改用下面命令，将 my-review 换成对应别名。

```sh
node "$HOME/.agents/skills/agent-router/scripts/engine/agent.mjs" key my-review
```

也可选择 env，仅填写以 _KEY 结尾的专用环境变量名。只有启动服务的进程能看到该变量时才生效，图形应用不会必然继承终端变量。不要把其他服务的密钥转给中转站。无认证 none 只允许回环地址。更改配置前检查同名项，保留无关字段和别名。改动目的地后重新确认可信性。配置别名不会自动触发任务或产生费用。

| 协议 | 适合的服务 | 向导预填基础地址 |
| --- | --- | --- |
| chat | OpenAI Chat Completions 或兼容中转站 | https://api.openai.com/v1 |
| responses | OpenAI Responses 或兼容服务 | https://api.openai.com/v1 |
| anthropic | Claude Messages | https://api.anthropic.com/v1 |
| gemini | Gemini 原生 generateContent，模型填裸 ID | https://generativelanguage.googleapis.com/v1beta |
| ollama | 本机 Ollama 原生接口 | http://127.0.0.1:11434 |
| studio | 本机 LM Studio 的兼容接口 | http://127.0.0.1:1234/v1 |
| web | 已配对的浏览器 对话页 | 需填完整空白对话网址 |

基础地址需要版本前缀时保留它，不再附加 /chat/completions、/responses 或 /messages。密钥只会在实际请求时读取。出错时不自动重试或按其他服务的协议探测。API 默认超时 120 秒，单轮最多 4096 个输出 token。不同提供商的输出和推理参数可能不同，需按模型实际支持项设置。

## 自定义角色与配置

profiles 是别名到服务的映射，roles 是角色名到提示词的映射。新角色仅改变分工。不要使用 prompt 代替访问控制。以下是独立示例，合并时保留既有配置。示例地址与模型名需要替换。

```json
{
  "profiles": {
    "team-review": {
      "protocol": "chat",
      "url": "https://example.invalid/v1",
      "model": "your-model-id",
      "auth": "env",
      "env": "TEAM_REVIEW_API_KEY",
      "role": "java-review",
      "maxTokens": 2048,
      "timeout": 120
    },
    "gemini-low": {
      "protocol": "web",
      "url": "https://example.invalid/app",
      "model": "Neon",
      "effort": "low"
    }
  },
  "roles": {
    "java-review": "审查 Java 并发、异常传播和兼容性。按风险排序并给出可验证的最小修改。"
  }
}
```

## 网页接入

页面匹配模板时直接按 README 运行 `--site`。网址和别名保存在本机，配对会写入 `~/.config/agent-router/profiles.json` 和本机配对目录（macOS 为 `~/Library/Application Support/WebAgentBridge/`，其他两端为 `~/.config/agent-router/bridge/`）。同名不同地址会停止，避免把任务改发到其他网站。

例如 ChatGPT 风格页面只有发送按钮不同，在终端当前目录创建 `my-site.json`，替换网址和按钮选择器。其余字段沿用模板。

```json
{
  "url": "https://example.invalid/chat",
  "profile": "chat",
  "alias": "chatgpt-web",
  "selectors": { "send": "button[data-action='submit']" }
}
```

```sh
node "$HOME/.agents/skills/agent-router/scripts/engine/bridge.mjs" --pair ./my-site.json
```

用[对应浏览器](../AI_SETUP.md)和 Tampermonkey 安装临时链接中的脚本，十分钟内有效，勿分享。安装后按 Control+C。修改配置后重新配对并更新脚本。完整字段见[通用模板](../scripts/engine/generic.json)。不要填写密码、Cookie 或带登录参数的链接。

默认别名是模板名加 `-web`。旧用户可用 `gemini` 搭配 `gemini-web`、`chat` 搭配 `chatgpt-web`。若页面确实匹配原版 Neon 菜单或 Sol/Astra 滑杆，在 JSON 顶层加 `"usePreset": true` 恢复相应档位。默认使用当前模型，调用时省略 model 和 effort。用 `web_agent_status` 核对 choices，只有启用对应预设后才适用上面的 gemini-low 示例。

## 验证

用 list 检查别名和目的地址，不会读取 API Key。用户明确授权真实测试后，先发送一句不含私有数据的短题，再测附件与多轮。配置表、模拟服务和真实服务的验证结果要分别报告。
