# 在这台 Mac 配置子代理

## 首选流程

在 Finder 打开本 Skill 的 [setup.command](../scripts/setup.command)，或从终端运行以下命令。

```sh
node "$HOME/.agents/skills/agent-router/scripts/engine/agent.mjs" setup
```

使用新的英文别名，输入服务端基础地址和准确模型 ID。向导不会发起推理请求。远程服务默认使用 keychain，最后由 macOS 的 security 命令在本机提示输入密钥。不要把真实密钥发送到聊天、网页、命令参数、JSON、日志或源码。配置保存在 ~/.config/agent-router/profiles.json，密钥条目按协议、基础地址和别名区分。更换密钥时改用下面命令，将 my-review 换成对应别名。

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
| web | 已配对的 Safari 对话页 | 需填完整空白对话网址 |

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
      "url": "https://www.mxoai.cn/app",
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

已有 gemini-web 与 chatgpt-web 两个内置别名。新站点先复制 [generic.json](../scripts/engine/generic.json) 到工作目录，改为 HTTPS 空白对话网址和匹配的选择器。只向受信任的网页授予必要权限。在用户授权安装后执行以下命令。

```sh
node "$HOME/.agents/skills/agent-router/scripts/engine/bridge.mjs" --pair ./my-site.json
```

临时链接有效十分钟，包含本机配对信息，请勿分享。通过 Safari 的 Tampermonkey 安装，完成后关掉临时页并停止安装进程。再运行 setup 选择 web 并指定同一网址。通用页面使用当前模型。调度器为 0.9.0，浏览器脚本协议仍为 0.8.0。各工作区应指向同一版桥接。CLI 的 run 在输入结束后释放本地会话，submit 可在进程退出后继续。分阶段时限见[验证与运行边界](verification.md)。

## 验证

用 list 检查别名和目的地址，不会读取 API Key。用户明确授权真实测试后，先发送一句不含私有数据的短题，再测附件与多轮。配置表、模拟服务和真实服务的验证结果要分别报告。
