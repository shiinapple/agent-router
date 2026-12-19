import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
} from "node:fs";

const directory = join(homedir(), ".config", "agent-router");
export const configPath = join(directory, "profiles.json");
export const protocols = {
  chat: ["https://api.openai.com/v1", "/chat/completions"],
  responses: ["https://api.openai.com/v1", "/responses"],
  anthropic: ["https://api.anthropic.com/v1", "/messages"],
  gemini: ["https://generativelanguage.googleapis.com/v1beta", "/models/"],
  ollama: ["http://127.0.0.1:11434", "/api/chat"],
  studio: ["http://127.0.0.1:1234/v1", "/chat/completions"],
};
export const roles = {
  general: "按要求完成任务。明确区分事实、推测和未验证部分。",
  reviewer:
    "独立审查提供的材料。按严重性列出证据、影响、最小改动和验证办法。没有发现时明确说明覆盖范围。",
  researcher:
    "围绕问题提取证据和不确定点。保留给定来源，不虚构网址、引用、实时检索或验证结果。",
  writer: "根据提供的材料写成可直接使用的文稿，保留准确数值、来源和条件。",
  coder:
    "给出可审核的实现或最小补丁、风险与测试建议。没有运行的测试不要声称通过。",
  tester: "列出边界、异常、测试输入、预期结果和复现步骤，区分设计与实测。",
  planner: "拆分任务，指出依赖、并行部分、交付标准与需要用户决定的事项。",
};
const validName = (n) =>
  typeof n === "string" &&
  /^[a-z][a-z0-9_-]{0,47}$/.test(n) &&
  !Object.hasOwn(Object.prototype, n);
const builtins = {
  "gemini-web": { protocol: "web", url: "https://www.mxoai.cn/app" },
  "chatgpt-web": { protocol: "web", url: "https://xlnode.xychatai.com/" },
};
export const local = (url) =>
  ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
export function validate(name, p) {
  if (
    !validName(name) ||
    !p ||
    typeof p !== "object" ||
    (!Object.hasOwn(protocols, p.protocol) && p.protocol !== "web")
  )
    throw Error("无效配置名或协议");
  if (
    Object.keys(p).some(
      (k) =>
        ![
          "protocol",
          "url",
          "model",
          "auth",
          "env",
          "maxTokens",
          "timeout",
          "effort",
          "role",
        ].includes(k),
    )
  )
    throw Error("未知配置字段。禁止在配置中写入明文密钥");
  const u = new URL(p.url);
  if (
    (u.protocol !== "https:" && !(u.protocol === "http:" && local(p.url))) ||
    u.username ||
    u.password ||
    u.hash ||
    u.search
  )
    throw Error("仅支持无凭据和查询参数的 HTTPS 地址或本机服务");
  if (p.role !== undefined && !validName(p.role)) throw Error("角色名无效");
  if (p.protocol === "web") {
    if (u.protocol !== "https:" || p.auth || p.env)
      throw Error("网页只使用已登录的 HTTPS 站点");
    return { ...p, url: u.href };
  }
  if (
    typeof p.model !== "string" ||
    !/^[\w][\w.\-:/@+]{0,159}$/.test(p.model) ||
    p.model.includes("..")
  )
    throw Error("请填写有效模型 ID");
  if (
    !["env", "keychain", "none"].includes(p.auth) ||
    (p.auth === "none" && !local(p.url))
  )
    throw Error("远程 API 需要密钥引用");
  if (p.auth === "env" && !/^[A-Z][A-Z0-9_]{1,90}_KEY$/.test(p.env))
    throw Error("环境变量名需以 _KEY 结尾");
  for (const [v, max] of [
    [p.timeout ?? 120, 600],
    [p.maxTokens ?? 4096, 65536],
  ])
    if (!Number.isInteger(v) || v < 1 || v > max)
      throw Error("超时或输出上限无效");
  if (
    p.effort !== undefined &&
    (!["chat", "responses", "studio"].includes(p.protocol) ||
      !["minimal", "low", "medium", "high", "xhigh"].includes(p.effort))
  )
    throw Error("当前协议不支持该推理档位");
  return { ...p, url: u.href.replace(/\/+$/, "") };
}
function raw() {
  if (!existsSync(configPath)) return { profiles: {}, roles: {} };
  try {
    const c = JSON.parse(readFileSync(configPath, "utf8"));
    if (
      !c.profiles ||
      typeof c.profiles !== "object" ||
      Array.isArray(c.profiles)
    )
      throw Error();
    return c;
  } catch {
    throw Error("用户配置无法解析，请检查 profiles.json");
  }
}
export function settings() {
  const c = raw(),
    profiles = { ...builtins },
    instructions = { ...roles };
  for (const [n, p] of Object.entries(c.profiles)) {
    if (Object.hasOwn(builtins, n)) throw Error("内置网页别名不可覆盖");
    profiles[n] = validate(n, p);
  }
  for (const [n, t] of Object.entries(c.roles ?? {})) {
    if (!validName(n) || typeof t !== "string" || !t.trim() || t.length > 6000)
      throw Error("角色配置无效");
    instructions[n] = t;
  }
  return { profiles, instructions };
}
export function configure(name, p, replace = false) {
  const c = raw();
  if (
    Object.hasOwn(builtins, name) ||
    (Object.hasOwn(c.profiles, name) && !replace)
  )
    throw Error("配置已存在，请使用新别名或明确更新");
  c.profiles[name] = validate(name, p);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const tmp = configPath + "." + process.pid;
  writeFileSync(tmp, JSON.stringify(c, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  renameSync(tmp, configPath);
}
export const service = (p) =>
  "cn.shiinapple.agent-router/" + p.protocol + "/" + p.url;
function secret(name, p) {
  if (p.auth === "none") return "";
  const value =
    p.auth === "env"
      ? process.env[p.env]
      : spawnSync(
          "/usr/bin/security",
          ["find-generic-password", "-s", service(p), "-a", name, "-w"],
          { encoding: "utf8", timeout: 30000 },
        ).stdout?.trim();
  if (!value || /\s/.test(value)) throw Error("密钥未设置或钥匙串未授权");
  return value;
}
export function requestFor(p, system, messages, key) {
  const headers = { "content-type": "application/json" };
  const model = p.model,
    limit = p.maxTokens ?? 4096;
  let url = p.url + protocols[p.protocol][1],
    body;
  const dialogue = [{ role: "system", content: system }, ...messages];
  switch (p.protocol) {
    case "gemini":
      if (key) headers["x-goog-api-key"] = key;
      url += encodeURIComponent(model) + ":generateContent";
      body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        })),
        generationConfig: { maxOutputTokens: limit },
      };
      break;
    case "anthropic":
      headers["anthropic-version"] = "2023-06-01";
      if (key) headers["x-api-key"] = key;
      body = { model, system, messages, max_tokens: limit };
      break;
    case "ollama":
      body = {
        model,
        messages: dialogue,
        stream: false,
        options: { num_predict: limit },
      };
      break;
    case "responses":
      body = {
        model,
        instructions: system,
        input: messages,
        max_output_tokens: limit,
        store: false,
      };
      if (p.effort) body.reasoning = { effort: p.effort };
      break;
    default:
      body = {
        model,
        messages: dialogue,
        stream: false,
        [new URL(url).hostname === "api.openai.com"
          ? "max_completion_tokens"
          : "max_tokens"]: limit,
      };
      if (p.effort) body.reasoning_effort = p.effort;
  }
  if (key && !["anthropic", "gemini"].includes(p.protocol))
    headers.authorization = "Bearer " + key;
  return { url, headers, body };
}
export function parseAnswer(protocol, data) {
  let answer, end;
  switch (protocol) {
    case "gemini": {
      const c = data.candidates?.[0];
      answer = c?.content?.parts
        ?.filter((t) => !t.thought)
        .map((t) => t.text)
        .join("\n");
      end = c?.finishReason;
      break;
    }
    case "anthropic":
      answer = data.content
        ?.filter((t) => t.type === "text")
        .map((t) => t.text)
        .join("\n");
      end = data.stop_reason;
      break;
    case "responses":
      answer =
        data.output_text ||
        data.output
          ?.filter((m) => m.type === "message")
          .flatMap((m) => m.content ?? [])
          .filter((i) => i.type === "output_text")
          .map((i) => i.text)
          .join("\n");
      end = data.status;
      break;
    case "ollama":
      if (data.done === false) throw Error("Ollama 尚未完成生成");
      answer = data.message?.content;
      end = data.done_reason;
      break;
    default:
      answer = data.choices?.[0]?.message?.content;
      end = data.choices?.[0]?.finish_reason;
  }
  if (
    end &&
    !["STOP", "stop", "end_turn", "completed", "stop_sequence"].includes(end)
  )
    throw Error("服务未完整生成正文，请检查输出上限、模型或服务限制");
  if (typeof answer !== "string" || !answer.trim())
    throw Error("服务没有返回文本");
  return answer;
}
export async function generate(name, p, system, messages) {
  const key = secret(name, p);
  const { url, headers, body } = requestFor(p, system, messages, key);
  const timeout = AbortSignal.timeout(1000 * (p.timeout ?? 120));
  let r;
  try {
    r = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: timeout,
    });
  } catch {
    throw Error(
      timeout.aborted
        ? "请求超时，可能已计费，请先核对"
        : "连接失败或重定向被拒绝，未自动重试",
    );
  }
  if (!r.ok) {
    await r.body?.cancel();
    throw Error("API HTTP " + r.status + "，未重试或切换服务");
  }
  let data;
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of r.body) {
      size += chunk.length;
      if (size > 5000000) throw Error();
      chunks.push(chunk);
    }
    data = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    if (timeout.aborted) throw Error("响应正文超时，可能已计费，请先核对");
    throw Error("API 响应超限或格式错误");
  }
  const answer = parseAnswer(p.protocol, data);
  return key ? answer.replaceAll(key, "[已隐藏]") : answer;
}
