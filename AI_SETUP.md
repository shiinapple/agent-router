# AI 安装手册

当用户说「按 AI_SETUP.md 帮我配置好」时，由你在用户授权的电脑上完成以下流程。默认目标是 macOS 上的 Codex、agent-router Skill 和 web_agent MCP。安装这一个仓库即可。不要在安装过程中把本手册当成调用外部模型的授权。

## 1. 先识别现场

在仓库根目录阅读 SECURITY.md、README.md、SKILL.md 和 references/configuration.md。优先使用用户打开的副本，包括用户自己的 fork。只有用户给了仓库链接且本机没有副本时才克隆到新的临时目录。检查来源、工作树及将要执行的脚本，不把本地改动推到 GitHub。

```sh
uname -s
command -v git node unzip codex
node --version
git status --short
git rev-parse --short HEAD
codex mcp get web_agent
```

- 以 Node.js 26 为已验证环境。先找已安装的版本，缺依赖时按用户授权用已有包管理器补齐，优先使用独立路径，保留其他项目的默认版本。只在需要本地 Word 导出时检查 Python 3。无需 npm install。
- 非 macOS 不照搬 Safari 和钥匙串步骤。其他客户端按其实际配置方式注册 stdio，先确认支持的 Skill 路径。没有终端权限时说明缺少的能力。
- 若只有下载的源码 ZIP，没有 Git 历史，不能运行 git archive。核对来源和文件完整性后采用第 2 节的 ZIP 分支。不要擅自用上游版本替换用户副本。
- 检查已有安装、符号链接、MCP 命令和别名。相同配置直接复用。已有版本不同，说明差异和影响，获得升级授权后备份再修改。不要打印整个客户端配置、密钥或配对目录内容。

从用户的话和已有配置中提取目标。信息不足时只问一次，例如「你用的是网页登录的会员、API，还是本机模型？网页给我空白对话页地址和界面类型就行。API 或本机模型请告诉我协议、基础地址和模型名。不要发密码或密钥。」用户只说了订阅会员时，先确认是否在网页聊天，别假定有 API 权限。等待时可完成公共步骤。

## 2. 安装公共部分

在仓库根目录执行，命令分块运行时重新设置变量。检查每步退出码，失败就先定位原因。测试使用模拟数据。

```sh
node --test --test-timeout=45000 scripts/engine/*.test.mjs
```

Git 副本测试通过后运行以下命令。打包读取 HEAD，若有未提交的安装文件改动，先说明差异，不要替用户提交或丢弃改动。已有同名压缩包先保留。

```sh
sh scripts/package.sh
```

仅在目标不存在时执行首次安装。已安装时比较关键源码和适配器，再决定是否跳过。

```sh
dest="$HOME/.agents/skills/agent-router"
engine="$dest/scripts/engine"
(
  set -eu
  test ! -e "$dest" && test ! -L "$dest"
  mkdir -p "$HOME/.agents/skills"
  unzip -qn dist/agent-router.zip -d "$HOME/.agents/skills"
  test -f "$dest/SKILL.md"
  node "$engine/agent.mjs" list
)
```

**源码 ZIP 分支**也要先测试并检查目标不存在。用 scripts/package.sh 的文件清单，在临时目录按原结构组装 agent-router/，排除本机配置、生成脚本、凭据、符号链接和额外文件。核对后移到上述目标，再运行 list。无法核实文件来源时，请用户提供对应仓库地址或可信发布包。

仅当确认 web_agent 尚未注册时执行 add。若 get 报的是权限或配置错误，先修复原因。

```sh
engine="$HOME/.agents/skills/agent-router/scripts/engine"
codex mcp add web_agent -- "$(command -v node)" "$engine/bridge.mjs"
codex mcp get web_agent
```

核对命令指向可执行的 Node 绝对路径，参数指向安装目录，不能指向临时副本。其他 stdio 客户端使用相同命令和参数。继续配置选定渠道。

## 3. 网页会员

1. 只用 Safari。确认目标是用户授权的 HTTPS 空白聊天页，排除会话 ID、凭据、查询参数和片段。让用户在 Safari 完成登录、验证码和扩展授权。Safari 不可用时保留公共安装进度。不要提取 Cookie。
2. 根据编辑器、发送按钮和回复区域选模板。Gemini 风格用 gemini，ChatGPT 用 chat，Claude 用 claude，其他先用 generic。只在获准查看网页时检查 DOM，避免读取对话内容。不能仅凭域名判断模型。
3. 先用 agent.mjs list 和 bridge.mjs --status 检查本机记录。已配对且脚本正常时跳过重新配对。同名对应不同网址时另取别名。同一网址重配会更新站点记录，先确认旧脚本的影响。
4. 在用户可见的 Mac 本地交互终端运行下面的示例，按实际模板替换 gemini。用本机终端接收安装链接，别把链接或脚本正文贴入 AI 对话、日志或工单。若执行工具会回传链接，让用户在本机终端执行这一小步。

```sh
engine="$HOME/.agents/skills/agent-router/scripts/engine"
printf '空白聊天页 HTTPS 地址：'
read -r site
node "$engine/bridge.mjs" --site "$site" gemini
```

5. 配对会自动创建 gemini-web 等别名。需要自定义别名时在模板后追加别名。用户在 Safari 中打开终端显示的本机链接，核对匹配范围，在 Tampermonkey 确认安装并启用。十分钟后链接失效。安装完成停止本次安装服务，刷新空白页。用户完成后从这里继续，不重复安装。
6. 若只有个别元素不同，由你在仓库外创建仅当前用户可读的 JSON，按 [选择器示例](references/configuration.md#网页接入) 只覆盖不同字段，用 --pair 代替 --site。保持当前模型，只有确认菜单和档位相符且用户需要切换时才启用 usePreset。页面流程完全不同就具体说明缺失的适配，不能把配对记录当作可用证明。

## 4. API 或本机模型

仅在用户选择此渠道时执行。此分支无需网页扩展。已有同名同目标配置直接复用，先核对协议、模型和密钥来源。

```sh
node "$HOME/.agents/skills/agent-router/scripts/engine/agent.mjs" setup
```

向导需要真实 TTY。按顺序填入英文别名、协议、基础网址、角色、准确模型 ID、认证方式、可选环境变量名、输出上限。按 [协议表](references/configuration.md) 处理版本路径，避免重复追加方法名。核对摘要后输入 yes。远程优先 keychain，由用户在本机安全提示中输入密钥。使用 env 只填写以 _KEY 结尾的专用变量名，并确认客户端能继承。none 仅限无认证的回环服务。不要把密钥交给 AI 或写入命令行。向导中断后重新检查别名再继续。

## 5. 验收和交接

先从安装目录核对别名和网页站点。只向用户报告本次目标。

```sh
engine="$HOME/.agents/skills/agent-router/scripts/engine"
node "$engine/agent.mjs" list
node "$engine/bridge.mjs" --status
```

让客户端重新连接 MCP。若需重启当前聊天所在的客户端，先交代进度和恢复点，让用户重开会话后说「按 AI_SETUP.md 从第 5 节继续验收」。检查 tools/list 包含 list_agents 和 web_agent_status，实际调用 list_agents 核对别名、协议、目标和模型。网页还要调用 web_agent_status 对照 sites、choices、defaultModel，核对 paired 和 Safari 扩展状态。

如果当前会话尚未加载 MCP，可先在同一终端直接验证本机桥接。下面只检查工具发现和配置读取，不输出站点或密钥。

```sh
engine="$HOME/.agents/skills/agent-router/scripts/engine"
node --input-type=module - "$engine/bridge.mjs" <<'NODE'
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const child = spawn(process.execPath, [process.argv[2]], { stdio: ['pipe','pipe','inherit'] });
const lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
const timer = setTimeout(() => child.kill(), 10000);
const send = msg => child.stdin.write(JSON.stringify({jsonrpc:'2.0', ...msg}) + '\n');
async function rpc(id, method, params) {
  send({id, method, params});
  const msg = JSON.parse((await lines.next()).value);
  assert.equal(msg.id, id);
  assert.ok(msg.result && !msg.result.isError);
  return msg.result;
}
try {
  await rpc(1,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'check',version:'1'}});
  send({method:'notifications/initialized'});
  const {tools} = await rpc(2,'tools/list',{});
  for (const name of ['list_agents','web_agent_status'])
    assert.ok(tools.some(t => t.name === name));
  const result = await rpc(3,'tools/call',{name:'list_agents',arguments:{}});
  assert.ok(Array.isArray(JSON.parse(result.content[0].text).profiles));
  console.log('本机 MCP 检查通过');
} finally {
  clearTimeout(timer);
  child.stdin.end();
}
NODE
```

本机桥接通过只证明进程能响应。客户端是否加载、网页登录是否有效、模型是否能回复分别验收。没有明确授权就不发送测试消息、不上传文件、不消耗额度。若用户已授权真实测试，仅向指定目标发送「请只回复 OK」，不带附件，不提高档位。无响应先检查是否已经发送，避免重复扣费。

最后用几句话报告安装位置和版本、已配置别名、测试结果、客户端连接情况、真实调用是否验证。给出一条带实际别名的使用示例。若仍受阻，写明具体错误、已完成步骤和下一步由谁操作。不要用「全部完成」概括未验证的环节。
