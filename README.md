# agent-router

把一份补丁交给指定模型审查，改完再让它复查。agent-router 通过 MCP 把任务交给已配置的网页、API 或本地模型，Skill 负责选择渠道和延续会话。网页任务可以排队，提交后可以继续做别的事。

**Windows · Linux · macOS · Node.js 26 · MCP 0.9.0 · Tampermonkey 模板 0.8.0**

[配置模型](references/configuration.md) · [运行边界](references/verification.md) · [安全说明](SECURITY.md)

## 网页会员先做什么？

1. 在平时用的浏览器里打开中转站，自己登录，切到空白对话页。告诉 AI 浏览器名称和不含凭据的入口地址。无需提供密码、Cookie 或旧对话。
2. 如果还没有 [Tampermonkey（油猴）](https://www.tampermonkey.net/)，可以等 AI 引导你从官方商店安装。Chrome 和 Edge 用户按[官方说明](https://www.tampermonkey.net/faq.php#Q209)检查用户脚本权限。扩展装一次即可。
3. 按下方提示交给 AI。配对时在同一个浏览器配置文件里确认安装本站脚本。换电脑、浏览器配置文件或站点时需要重新确认，通常不用重写脚本。仅使用 API 或本机模型可跳过以上步骤。

例如直接说「按 AI_SETUP.md 帮我安装。我已在 Chrome 登录，页面是 ChatGPT 风格，请先检查能否复用模板。」

## 接自己的订阅网页

页面结构相同，选一个模板并输入网址即可，源码不用改。每个人在自己的浏览器 登录和安装脚本。仓库不提供账号或订阅额度。

| 页面情况 | 需要改什么 |
| --- | --- |
| Gemini、ChatGPT、Claude 风格 | 选 `gemini`、`chat`、`claude`，默认沿用当前模型 |
| 普通对话页 | 先试 `generic` |
| 只有个别按钮不同 | 在[本机配置](references/configuration.md#网页接入)覆盖对应的 CSS 选择器 |
| 操作流程不同，例如模型菜单需要分步点击 | 保留当前模型，或扩展[页面适配器](scripts/engine/adapters/) |

从 0.9.0 升级时，旧内置别名已移除。请先停用旧脚本，按下方网页步骤重新配对，核对地址后再使用。原有档位和别名的恢复方法见[配置说明](references/configuration.md#网页接入)。

## 交给 AI 安装

已经下载或克隆仓库？在能操作本机的 AI 编程助手里打开仓库目录，直接说一句：

> 请阅读根目录的 [AI_SETUP.md](AI_SETUP.md)，按里面的步骤帮我安装、配置并验证 agent-router。

还没有下载？可以直接发：

> 请克隆 https://github.com/shiinapple/agent-router ，阅读 AI_SETUP.md，帮我从头配置好。我用的是网页会员。

AI 会检查已有安装，按你选的渠道配置。网页登录、扩展确认和密钥输入由你在本机完成。中途重启后可以让 AI 按手册继续验收。

## 功能自检

对编程助手说「阅读 AI_SETUP.md，按文档完成安装、配置和验证，把结果告诉我」。助手按网站实际控件适配，只有发送或附件加发送也可以接入。安装后自动汇报通过、失败、不支持和未验证项。下面是单独复查本机的命令。

在仓库根目录执行。使用 Node.js 26，生成的 Markdown 文件可直接交给 AI 逐项检查。文件名已存在时请换新名称。

```sh
node scripts/selftest.mjs --report agent-router-check.md
```

不带 --report 时仅输出到终端。测试使用本机进程和模拟网页，不启动真实浏览器，不调用付费模型。通过、失败、跳过分别统计。客户端中断后，后台进程和原标签仍在时可查询任务并继续追问。后台进程退出会丢失任务。详见[验证边界](references/verification.md)。

## 手动安装

每台电脑独立安装、配对和登录。使用 Node.js 26，项目只依赖 Node 内置模块。生成或校验 Word 文件另需 Python 3。网页渠道需要图形桌面和 Tampermonkey。

| 系统 | 终端 | 默认网页浏览器 | 远程 API 密钥 |
| --- | --- | --- | --- |
| Windows | PowerShell | Microsoft Edge | 专用环境变量 |
| Linux | Bash | /usr/bin/firefox | 专用环境变量 |
| macOS | zsh | Safari | 钥匙串或专用环境变量 |

Windows 和 Linux 可通过 `AGENT_ROUTER_BROWSER` 指定安装脚本的浏览器程序绝对路径。详细注册方式见 [AI 安装手册](AI_SETUP.md)。三端均可显式选择 Chrome，macOS 默认 Safari。API 或本机模型无需浏览器。

### 1. 安装

克隆或下载并解压仓库后，在仓库根目录执行。检查每条命令的结果。安装目录已存在时不会覆盖。

```sh
node --version
node --test --test-timeout=45000 "scripts/engine/*.test.mjs"
node scripts/install.mjs
codex mcp get web_agent
```

### 2. 注册 MCP

按平台设置变量。只有确认尚未注册时才执行 add。已注册则核对 Node 和 bridge.mjs 的路径。后续命令在同一个终端运行。

**Windows PowerShell**

```powershell
$skill = Join-Path $HOME '.agents/skills/agent-router'
$engine = Join-Path $skill 'scripts/engine'
$nodePath = (Get-Command node.exe).Source
codex mcp add web_agent -- "$nodePath" "$engine/bridge.mjs"
```

**Linux 和 macOS**

```sh
skill="$HOME/.agents/skills/agent-router"
engine="$skill/scripts/engine"
codex mcp add web_agent -- "$(command -v node)" "$engine/bridge.mjs"
```

**三个系统共同检查**

```sh
codex mcp get web_agent
node "$skill/scripts/check.mjs"
node "$engine/agent.mjs" list
```

首次安装时别名列表可以为空。重连 MCP 后，在新会话中输入「使用 $agent-router 调用 list_agents，只列出配置，不发任务」。其他 stdio 客户端使用 Node 绝对路径和 bridge.mjs 绝对路径。

### 3. 选择渠道

**API 或本地模型**　执行 `node "$engine/agent.mjs" setup`。模型名称、地址和密钥来源见[配置说明](references/configuration.md)。不要把密钥粘贴给 AI。

**网页模型**　在表中对应浏览器启用 Tampermonkey，登录你获准使用的网站。以 Gemini 风格为例，Windows PowerShell 运行 `$site = Read-Host 'HTTPS URL'`，Linux 和 macOS 运行 `read -r site`，输入不含查询参数和登录凭据的 HTTPS 空白聊天页地址，然后执行以下命令。

```sh
node "$engine/bridge.mjs" --site "$site" gemini
```

模板还可选 `chat`、`claude` 和 `generic`。自定义选择器见[配置说明](references/configuration.md)。用同一浏览器打开终端打印的本机链接，确认站点和权限后安装脚本。链接十分钟有效。安装完成后按 Control+C 停止安装服务，再执行以下检查。

```sh
node "$engine/bridge.mjs" --status
```

配对命令自动保存本机别名，例如 `gemini-web`。同类第二个站点在命令末尾加一个新别名，例如 `--site "$site" gemini work-web`。仓库包含[脚本模板](scripts/engine/script.template.js)和[站点适配器](scripts/engine/adapters/)。只有本机生成的脚本才含有正确的站点与配对凭据，切勿分享。

异步工具使用 `submit_web_task` 提交，使用 `web_task_result` 查询。复查时将成功轮次的 jobId 传给 replyTo。避免在结果不明时重复提交。文件只能从获准工作区的 outputs 直接选取，逐个点名授权。详见 [SKILL.md](SKILL.md)。

## 更新与卸载

升级前等待正在执行的任务结束，备份已有 Skill 和 MCP 配置，检查[变更记录](CHANGELOG.md)。将旧安装目录移到技能目录之外再安装新版，避免同时启用两套脚本。浏览器协议变化时需重新配对。

卸载时先确认 web_agent 指向本项目，再执行 `codex mcp remove web_agent`，禁用对应的 Tampermonkey 脚本，将安装目录移出技能目录。个人模型配置、钥匙串、配对目录和工作文件会保留，位置见配置说明与安全说明。各系统配对目录见 [AI_SETUP.md](AI_SETUP.md)。

## 许可与贡献

采用 [GNU AGPL v3](LICENSE)。网页编辑器逻辑基于 [ChuTM/gemini-bridge 的 5b7acfd 版本](https://github.com/ChuTM/gemini-bridge/tree/5b7acfd)，修改了 Safari 交互、中文界面适配和本机配对流程。修改记录见 [CHANGELOG.md](CHANGELOG.md)。欢迎按[贡献指南](CONTRIBUTING.md)提交改进。
