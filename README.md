# agent-router

把一份补丁交给指定模型审查，改完再让它复查。agent-router 通过 MCP 把任务交给已配置的网页、API 或本地模型，Skill 负责选择渠道和延续会话。网页任务可以排队，提交后可以继续做别的事。

**macOS · Node.js 26 · MCP 0.9.0 · Tampermonkey 模板 0.8.0**

[配置模型](references/configuration.md) · [运行边界](references/verification.md) · [安全说明](SECURITY.md)

## 接自己的订阅网页

页面结构相同，选一个模板并输入网址即可，源码不用改。每个人在自己的 Safari 登录和安装脚本。仓库不提供账号或订阅额度。

| 页面情况 | 需要改什么 |
| --- | --- |
| Gemini、ChatGPT、Claude 风格 | 选 `gemini`、`chat`、`claude`，默认沿用当前模型 |
| 普通对话页 | 先试 `generic` |
| 只有个别按钮不同 | 在[本机配置](references/configuration.md#网页接入)覆盖对应的 CSS 选择器 |
| 操作流程不同，例如模型菜单需要分步点击 | 保留当前模型，或扩展[页面适配器](scripts/engine/adapters/) |

从 0.9.0 升级时，旧内置别名已移除。请先停用旧脚本，按下方网页步骤重新配对，核对地址后再使用。原有档位和别名的恢复方法见[配置说明](references/configuration.md#网页接入)。

## 交给 AI 安装

把下面整段发给能操作你电脑的 AI 即可。建议先阅读安装计划。网页端需要你在 Safari 中登录和确认安装脚本。

```text
请帮我安装 https://github.com/shiinapple/agent-router 。
先阅读 README.md 和 SECURITY.md，核对 macOS、Node.js 26、Git 和 Codex CLI。
在临时目录克隆源码，检查脚本并运行测试，按 README 打包安装 Skill。
如已有 agent-router 或 web_agent，停下来说明差异，不要覆盖。
注册 web_agent stdio MCP，验证 tools/list 和 list_agents。
询问我需要网页、API 还是本地模型，只配置我选择的渠道。
网页只用 Safari 和 Tampermonkey，先和我确认站点，在我的电脑上生成配对脚本。
不要把配对链接、脚本正文、密码或 API Key 发到聊天里。登录和密钥输入由我本人完成。
不发送真实任务，不上传文件。最后说明安装位置、验证结果和还需要我操作的步骤。
```

## 手动安装

在 Mac 的终端中依次执行。项目使用 Node.js 内置模块，无需 npm install。网页渠道使用 Safari 与 Tampermonkey。生成本地 Word 文件时还需要 Python 3。

### 1. 获取源码并打包

```sh
git clone https://github.com/shiinapple/agent-router.git
cd agent-router
node --version
node --test --test-timeout=45000 scripts/engine/*.test.mjs
sh scripts/package.sh
```

确认测试全部通过。最后一条命令打包当前提交，生成或替换 `dist/agent-router.zip`，并输出 SHA-256。压缩包的顶层目录就是 `agent-router/`。

### 2. 安装 Skill

仍在仓库根目录执行。目标已存在时会停止，避免混装旧版文件。

```sh
(
  set -eu
  dest="$HOME/.agents/skills/agent-router"
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    echo "已存在 $dest，请先检查已有版本"
    exit 1
  fi
  mkdir -p "$HOME/.agents/skills"
  unzip -q -n dist/agent-router.zip -d "$HOME/.agents/skills"
  node "$dest/scripts/engine/agent.mjs" list
)
```

正常时会列出可用别名。出现错误请先停止。首次安装时别名列表可以为空。列出别名不会登录或发送消息。

### 3. 注册 MCP

先运行 `codex mcp list`。如果已有 `web_agent`，先核对现有路径，避免覆盖。如果尚未注册，在同一终端执行以下命令。

```sh
engine="$HOME/.agents/skills/agent-router/scripts/engine"
codex mcp add web_agent -- "$(command -v node)" "$engine/bridge.mjs"
codex mcp get web_agent
```

重启 Codex 或重新连接 MCP，在新会话中输入「使用 $agent-router 调用 list_agents，只列出配置，不发任务」。其他支持 stdio 的客户端可以直接用 Node 的绝对路径作为 command，唯一参数为 bridge.mjs 的绝对路径。

### 4. 选择一个渠道

**API 或本地模型**　在终端运行配置向导。模型名称、地址和密钥来源见[配置说明](references/configuration.md)。不要把密钥粘贴给 AI。

```sh
node "$engine/agent.mjs" setup
```

**网页模型**　先在 Safari 安装并启用 Tampermonkey，登录你获准使用的网站。以 Gemini 风格的网页为例，在终端输入空白聊天页的 HTTPS 地址，不要包含查询参数或登录凭据。

```sh
printf '请输入空白聊天页地址：'
read -r site
node "$engine/bridge.mjs" --site "$site" gemini
```

模板还可选 `chat`、`claude` 和 `generic`。自定义选择器见[配置说明](references/configuration.md)。用 Safari 打开终端打印的本机链接，确认站点和权限后安装脚本。链接十分钟有效。安装完成后按 Control+C 停止安装服务，再执行以下检查。

```sh
node "$engine/bridge.mjs" --status
```

配对命令自动保存本机别名，例如 `gemini-web`。同类第二个站点在命令末尾加一个新别名，例如 `--site "$site" gemini work-web`。仓库包含[脚本模板](scripts/engine/script.template.js)和[站点适配器](scripts/engine/adapters/)。只有本机生成的脚本才含有正确的站点与配对凭据，切勿分享。

异步工具使用 `submit_web_task` 提交，使用 `web_task_result` 查询。复查时将成功轮次的 jobId 传给 replyTo。避免在结果不明时重复提交。文件只能从获准工作区的 outputs 直接选取，逐个点名授权。详见 [SKILL.md](SKILL.md)。

## 更新与卸载

升级前等待正在执行的任务结束，备份已有 Skill 和 MCP 配置，检查[变更记录](CHANGELOG.md)。将旧安装目录移到技能目录之外再安装新版，避免同时启用两套脚本。浏览器协议变化时需重新配对。

卸载时先确认 web_agent 指向本项目，再执行 `codex mcp remove web_agent`，禁用对应的 Tampermonkey 脚本，将安装目录移出技能目录。个人模型配置、钥匙串、配对目录和工作文件会保留，位置见配置说明与安全说明。配对目录位于 `~/Library/Application Support/WebAgentBridge/`。

## 许可与贡献

采用 [GNU AGPL v3](LICENSE)。网页编辑器逻辑基于 [ChuTM/gemini-bridge 的 5b7acfd 版本](https://github.com/ChuTM/gemini-bridge/tree/5b7acfd)，修改了 Safari 交互、中文界面适配和本机配对流程。修改记录见 [CHANGELOG.md](CHANGELOG.md)。欢迎按[贡献指南](CONTRIBUTING.md)提交改进。
