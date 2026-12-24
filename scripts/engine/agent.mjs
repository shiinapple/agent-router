import { mac } from "./platform.mjs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { spawnSync } from "node:child_process";
import {
  configPath,
  settings,
  protocols,
  configure,
  service,
  validate,
  local,
} from "./providers.mjs";

process.env.AGENT_ROUTER_OUTPUTS = join(process.cwd(), "outputs");
const { router } = await import("./router.mjs");
const { shared } = await import("./shared.mjs");
const web = shared();
const routes = router(web);
async function wizard() {
  if (!process.stdin.isTTY) throw Error("请在本机终端运行配置向导");
  const ui = createInterface({ input: process.stdin, output: process.stdout });
  async function get(label, def = "") {
    const s = await ui.question(label + (def ? " [" + def + "]" : "") + "  ");
    return s.trim() || def;
  }
  let name, p;
  try {
    console.log(
      "配置子代理。模型服务可能收费。此步骤不发送模型请求。\n已有别名 " +
        Object.keys(settings().profiles).join("、"),
    );
    name = await get("英文别名，例如 my-review");
    if (Object.hasOwn(settings().profiles, name))
      throw Error(
        "别名已存在。更新密钥可执行 key 别名，添加服务请换一个别名。",
      );
    console.log(
      "chat 兼容接口 / responses OpenAI / anthropic Claude / gemini Google / ollama 本机 / studio LM Studio / web 已配对网页",
    );
    const protocol = await get("协议", "chat");
    if (protocol !== "web" && !Object.hasOwn(protocols, protocol))
      throw Error("未知协议");
    const url = await get(
      "基础网址，保留版本路径，不附加请求方法和密钥",
      protocols[protocol]?.[0],
    );
    const role = await get(
      "角色 " + Object.keys(settings().instructions).join("、"),
      "general",
    );
    if (!Object.hasOwn(settings().instructions, role))
      throw Error("未定义角色");
    p = { protocol, url, role };
    if (protocol !== "web") {
      p.model = await get("服务商提供的模型 ID");
      p.auth = await get(
        mac ? "密钥来源 keychain、env 或仅本机 none" : "密钥来源 env 或仅本机 none",
        local(url) ? "none" : mac ? "keychain" : "env",
      );
      if (p.auth === "env")
        p.env = await get(
          "环境变量名",
          name.toUpperCase().replaceAll("-", "_") + "_API_KEY",
        );
      p.maxTokens = Number(await get("每次输出 token 上限", "4096"));
    }
    p = validate(name, p);
    console.log(
      "请核实目的地址、模型和密钥方式",
      p.url,
      p.model ?? "网页默认",
      p.auth ?? "浏览器",
    );
    if ((await get("确认保存请输入 yes")) !== "yes") return;
  } finally {
    ui.close();
  }
  if (p.auth === "keychain") setKey(name, p);
  configure(name, p);
  console.log("已保存配置", name, configPath);
}
function setKey(name, p) {
  if (!mac) throw Error("仅 macOS 支持钥匙串，请用 env");
  if (!p || p.auth !== "keychain" || !process.stdin.isTTY)
    throw Error("请在本机终端指定钥匙串别名");
  console.log(
    "为 " +
      name +
      " 绑定 " +
      p.url +
      "。请在系统 Password 提示中输入密钥，不会回显。",
  );
  const child = spawnSync(
    "/usr/bin/security",
    ["add-generic-password", "-U", "-a", name, "-s", service(p), "-w"],
    { stdio: "inherit" },
  );
  if (child.status !== 0) throw Error("钥匙串未保存");
}
async function run() {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "setup") return wizard();
  if (cmd === "key") return setKey(arg, settings().profiles[arg]);
  if (cmd === "list" || !cmd)
    return console.log(JSON.stringify(routes.list(), null, 2));
  if (cmd === "status") return console.log(JSON.stringify(await web.status()));
  if (cmd === "result" || cmd === "cancel") {
    if (!arg) throw Error("需要 jobId");
    const result = await web.read({
      jobId: arg,
      cancel: cmd === "cancel",
      waitMs: cmd === "result" ? Number(process.argv[4] ?? 0) : 0,
    });
    return console.log(result.content[0].text);
  }
  if (!["run", "submit"].includes(cmd))
    throw Error("支持 list、setup、key、run、submit、result、status、cancel");
  const ui = createInterface({ input: process.stdin, terminal: false });
  let previous;
  try {
    for await (const line of ui) {
      if (!line.trim()) continue;
      let data;
      try {
        data = JSON.parse(line);
      } catch {
        throw Error("请每行输入一个 JSON 任务");
      }
      if (cmd === "submit") {
        console.log((await web.submit(data)).content[0].text);
        continue;
      }
      if (data.sessionId === "previous") {
        if (!previous) throw Error("上一轮没有保留会话");
        data.sessionId = previous;
      }
      const response = await routes.ask(data);
      const text = response.content[0].text;
      if (response.isError) throw Error(text);
      previous = data.keepSession
        ? text.match(/会话 ID ([a-f0-9-]{36})$/)?.[1]
        : undefined;
      console.log(JSON.stringify({ text }));
    }
  } finally {
    ui.close();
    await routes.dispose();
  }
}
try {
  await run();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
