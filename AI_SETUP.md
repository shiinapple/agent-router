# AI 安装手册

用户说「按 AI_SETUP.md 配置好」时，由你在用户授权的电脑上执行以下步骤，直到安装、注册、配置和验证完成。每台电脑独立运行。不要从另一台机器拷贝登录状态、生成的脚本、配对目录或 API 密钥。安装授权不包含发送真实任务。

## 1. 识别系统和需求

打开用户选定的仓库或解压后的源码目录。优先使用用户的 fork，只有用户给了链接且没有副本时才克隆。阅读 SECURITY.md、SKILL.md、references/configuration.md 和要执行的脚本。核对来源和工作树，不要替用户提交或覆盖改动。以下命令在仓库根目录执行，Windows 用原生 PowerShell，Linux 用 Bash，macOS 用 zsh。不要混用 WSL 和 Windows 的路径或进程。

```sh
node -p "JSON.stringify([process.platform, process.version, process.execPath, require('node:os').homedir()])"
codex mcp get web_agent
```

- 缺少 Node 时先用系统信息判断平台，按授权使用现有包管理器补齐 Node.js 26，保留其他项目的默认版本。源码 ZIP 无需 Git。无需 npm install、Bash 模拟器或系统 unzip。生成或校验 Word 文档需要 Python 3，Windows 检查 python.exe，其他系统检查 python3。
- 默认客户端是 Codex。缺少 CLI 时先确认用户实际使用的客户端，按其支持的 stdio 和 Skill 路径配置。区分未注册、权限不足和配置损坏。
- 只问缺少的信息。例如「你用网页登录的会员、API，还是本机模型？网页请给空白聊天页地址和界面类型。API 或本机模型请给协议、基础地址和模型名。不要发密码或密钥。」只说会员时先确认是否网页聊天。等待时可完成公共步骤。

| Node 平台 | 网页模式使用的浏览器 | 远程 API | 配对目录，相对用户主目录 |
| --- | --- | --- | --- |
| darwin | 默认 Safari | keychain 或 env | Library/Application Support/WebAgentBridge |
| win32 | 默认 Microsoft Edge | env | .config/agent-router/bridge |
| linux | 默认 /usr/bin/firefox | env | .config/agent-router/bridge |

Windows 和 Linux 需要桌面会话才能使用网页模式。按用户选择核对浏览器路径，默认 Windows 路径在 Program Files (x86) 下的 Microsoft/Edge/Application/msedge.exe。可执行下列命令查看将启动的程序，不会打开网页。

```sh
node --input-type=module -e "import {browserCommand} from './scripts/engine/platform.mjs'; console.log(browserCommand('https://example.invalid/')[0])"
```

Windows 和 Linux 使用其他浏览器时，给启动 MCP 的进程设置 AGENT_ROUTER_BROWSER，值是浏览器程序绝对路径，不包含参数。自定义下载目录用 AGENT_ROUTER_DOWNLOADS 的绝对路径。注册前通过 codex mcp add --help 核对 --env 用法，在 -- 前加入参数，例如 `--env "AGENT_ROUTER_BROWSER=/usr/bin/chromium"`。终端使用 CLI 时也要设置相同变量。已有调度进程沿用启动时环境，等任务完成、会话释放和进程空闲退出后再验证。macOS 默认使用 Safari，不自动切换。API 和本地模型无需安装浏览器扩展。

### 用户选择 Chrome 时

三个系统都支持显式指定 `AGENT_ROUTER_BROWSER=chrome`。遵守用户已有的浏览器限制。仅在用户选择 Chrome 时，在下方 add 命令的 web_agent 后、-- 前加入 `--env AGENT_ROUTER_BROWSER=chrome`。PowerShell 当前终端用 `$env:AGENT_ROUTER_BROWSER = "chrome"`，Bash 和 zsh 用 `export AGENT_ROUTER_BROWSER=chrome`。再运行上面的路径检查。macOS 通过 open 指定 Google Chrome，Windows 和 Linux 检查常见安装位置，非标准位置使用程序绝对路径。确认实际打开的配置文件与登录和配对时相同。没有确认时不要发送任务。

### 扩展和网页准备

请用户在选定浏览器打开空白聊天页并登录。先检查已有扩展，缺少时引导用户在 [Tampermonkey 官网](https://www.tampermonkey.net/) 选择对应商店并确认安装。Chrome 和 Edge 在扩展详情检查「允许用户脚本」，没有此项时参考[官方授权说明](https://www.tampermonkey.net/faq.php#Q209)。不得擅自修改浏览器安全设置。安装扩展和安装配对脚本是两次独立确认。

## 2. 测试、安装并注册

逐条运行，检查退出码。失败先找原因，不要继续执行依赖失败步骤的命令。

```sh
node --test --test-timeout=45000 "scripts/engine/*.test.mjs"
node scripts/install.mjs
```

安装器只复制清单中的文件，目标为用户主目录下的 .agents/skills/agent-router。已存在时先比较文件版本、链接和 MCP 路径。相同则跳过安装。版本不同先说明影响，获升级授权后备份旧目录再安装，保留本机配置。不要把 MCP 指向临时副本。

**Windows PowerShell** 中设置变量，确认没有 web_agent 时才运行 add。

```powershell
$skill = Join-Path $HOME '.agents/skills/agent-router'
$engine = Join-Path $skill 'scripts/engine'
$nodePath = (Get-Command node.exe).Source
codex mcp add web_agent -- "$nodePath" "$engine/bridge.mjs"
```

**Linux 和 macOS** 中设置变量，确认没有 web_agent 时才运行 add。

```sh
skill="$HOME/.agents/skills/agent-router"
engine="$skill/scripts/engine"
codex mcp add web_agent -- "$(command -v node)" "$engine/bridge.mjs"
```

后续步骤在同一终端执行。切换终端只重新设置变量。其他客户端的 stdio command 是 Node 绝对路径，args 只有 bridge.mjs 绝对路径。检查已注册的命令和参数。

```sh
codex mcp get web_agent
node "$skill/scripts/check.mjs"
node "$engine/agent.mjs" list
```

## 3. 网页会员

1. 核对用户授权的 HTTPS 空白聊天页，排除登录参数、会话 ID 和片段。只在选定浏览器安装并启用 Tampermonkey。让用户本人登录和完成验证码、扩展授权。不要读取 Cookie。检查扩展有目标站点和本机通信权限。
2. 依据网页结构选择 gemini、chat、claude 或 generic。只在已获准时查看编辑器、发送按钮和回复区域，不读无关对话。先用 list 和下方 --status 检查记录，配对正常则跳过。同名不同站点要换别名，同一站点重新配对前核对旧脚本的影响。
3. 在用户可见的本地交互终端读入地址。Windows 运行 `$site = Read-Host 'HTTPS URL'`，Linux 和 macOS 运行 `read -r site` 后输入网址。以下示例按实际模板替换 gemini。若工具会把临时链接回传到聊天，让用户在本机终端执行配对这一步。

```sh
node "$engine/bridge.mjs" --site "$site" gemini
```

4. 默认生成 gemini-web 等别名，可在模板后追加自定义别名。用选定浏览器打开本机临时链接，核对匹配范围，让用户确认安装。不要把链接或脚本贴到聊天、日志或仓库。链接十分钟失效。安装后停止本次安装服务，刷新空白页。用户完成后从这里继续。
5. 页面只有个别元素不同，由你在仓库外创建仅本人可读的 JSON，按[选择器示例](references/configuration.md#网页接入)只覆盖差异，使用 `node "$engine/bridge.mjs" --pair ./my-site.json`。默认沿用当前模型。确认菜单与档位吻合且用户要求切换时才启用 usePreset。页面流程不同则说明缺失的适配。

### 判断是否需要新适配

先复用现有模板。获准查看页面时，核对可见编辑器、发送按钮和回复容器。空白页可能没有回复，发送按钮也可能在输入前隐藏，标为待验证。优先选择稳定的 data-testid、aria-label 和语义属性，避免屏幕坐标、动态类名和元素序号。缩放或窗口宽度变化时先检查控件是否折叠。多个候选无法区分时停止，不试点发送。用户明确授权短消息测试后再验收回复提取。附件、菜单和模型切换单独验证。只保留必要的选择器差异，不保存页面正文。

## 4. API 或本机模型

只配置选定渠道。已有配置先核对别名、协议、目标、模型和认证方式，匹配则复用。

```sh
node "$engine/agent.mjs" setup
```

向导需要真实 TTY。按顺序填入英文别名、[协议](references/configuration.md)、基础网址、角色、准确模型 ID、认证方式、可选变量名和输出上限。不要重复追加接口方法名，核对摘要后输入 yes。使用 keychain 时用户在本机安全提示中输入密钥。env 只填写以 _KEY 结尾的专用变量名，由用户通过本机安全方式配置变量。确保启动客户端的进程能继承它，检查是否存在时不要输出值。不要在命令参数、MCP 注册参数、聊天或配置文件里放密钥。none 仅用于无认证回环服务。

## 5. 验收和交接

```sh
node "$skill/scripts/check.mjs"
node "$engine/agent.mjs" list
node "$engine/bridge.mjs" --status
node "$engine/agent.mjs" status
```

- check 验证本机 stdio 握手、工具发现和 list_agents。list 核对别名和目标。--status 检查网页记录，最后的 status 验证后台进程通信。首次安装无记录时空列表正常。不要把无关任务状态发给用户。
- 让客户端重新连接 MCP，实际调用 list_agents。网页渠道再调用 web_agent_status，核对 sites、choices、defaultModel、paired、扩展状态和登录。需要重启当前会话时先说明进度，让用户重开后说「按 AI_SETUP.md 从第 5 节继续验收」。恢复变量，不重复安装。
- 未经明确授权不要发送测试消息或上传文件。用户已授权真实测试时，只向指定目标发送「请只回复 OK」，不带附件，不提高档位。无响应先确认发送记录，避免重复扣费。
- 分别报告安装位置、别名、自动测试、后台进程、客户端加载、网页登录和真实调用的验证结果。给出一条含实际别名的使用示例。受阻时给出具体错误、已完成的部分和恢复步骤。
