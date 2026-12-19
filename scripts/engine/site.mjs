import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { randomBytes, createHmac } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { mx, xy, aliases, capabilities } from "./adapters/catalog.mjs";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import http from "node:http";
const root = join(
  homedir(),
  "Library",
  "Application Support",
  "WebAgentBridge",
);
const path = join(root, "active.json");
const profiles = JSON.parse(
  readFileSync(new URL("profiles.json", import.meta.url)),
);
profiles.generic = JSON.parse(
  readFileSync(new URL("./generic.json", import.meta.url)),
).selectors;
export function config(url, profile = "gemini", overrides = {}) {
  profile = Object.hasOwn(aliases, profile) ? aliases[profile] : profile;
  const u = new URL(url);
  if (
    (u.href === mx && profile !== "gemini") ||
    (u.href === xy && profile !== "chat")
  )
    throw Error("网址与模板不匹配");
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    u.search ||
    u.hash ||
    url.includes("?") ||
    url.includes("#") ||
    u.href.includes("*")
  )
    throw Error("请使用不带参数、片段或通配符的 HTTPS 空白对话地址");
  if (!Object.hasOwn(profiles, profile))
    throw Error("可用模板 " + Object.keys(profiles).join(", "));
  if (
    !overrides ||
    typeof overrides !== "object" ||
    Array.isArray(overrides) ||
    Object.keys(overrides).some((k) => !Object.hasOwn(profiles[profile], k))
  )
    throw Error("无效选择器配置");
  const selectors = { ...profiles[profile], ...overrides };
  for (const k of Object.keys(profiles.gemini))
    if (
      typeof selectors[k] !== "string" ||
      !selectors[k].trim() ||
      selectors[k].length > 2000
    )
      throw Error("缺少选择器 " + k);
  return { url: u.href, profile, selectors };
}
export { mx };
const store = (url) =>
  join(
    root,
    "site-" + createHash("sha256").update(url).digest("hex") + ".json",
  );
function load(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}
export function current(url) {
  if (!url) return load(path);
  return (
    load(store(url)) ??
    (url === mx ? load(join(root, "mxoai.json")) : load(path))
  );
}
export function sites() {
  const files = [path, join(root, "mxoai.json")];
  try {
    files.push(
      ...readdirSync(root)
        .filter((n) => /^site-[a-f0-9]{64}\.json$/.test(n))
        .map((n) => join(root, n)),
    );
  } catch {}
  return [
    ...new Map(
      files
        .map(load)
        .filter(Boolean)
        .map((s) => [s.url, s]),
    ).values(),
  ];
}
export function render(site) {
  const source = readFileSync(
    new URL("script.template.js", import.meta.url),
    "utf8",
  );
  const { key, ...publicSite } = site;
  const cap = capabilities(site);
  publicSite.auto = cap.automatic;
  publicSite.picker = cap.picker;
  const title =
    site.url === mx
      ? "MXOAI Gemini"
      : site.url === xy
        ? "Web Agent"
        : site.profile +
          " " +
          new URL(site.url).hostname +
          " " +
          createHash("sha256").update(site.url).digest("hex").slice(0, 6);
  return source
    .replace("Web Agent · Codex Bridge", title + " · Codex Bridge")
    .replace("/* ADAPTER */", () =>
      readFileSync(
        new URL("./adapters/" + site.profile + ".js", import.meta.url),
        "utf8",
      ),
    )
    .replace("__MATCH__", () => site.url + "*")
    .replace("__SITE__", () => JSON.stringify(publicSite))
    .replace("__LOCAL_KEY__", () => key);
}
export function fromFile(path) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  if (!data.url || new URL(data.url).hostname.endsWith(".invalid"))
    throw Error("请填入已授权的实际站点");
  return select(data.url, data.profile ?? "generic", true, data.selectors);
}
export function select(url, profile, auto = false, overrides = {}) {
  const configData = config(url, profile, overrides);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const secret = join(root, "secret");
  try {
    writeFileSync(secret, randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const key = createHmac("sha256", readFileSync(secret))
    .update(JSON.stringify(configData))
    .digest("hex");
  const site = { ...configData, key, auto };
  const path =
    site.url === mx
      ? join(root, "mxoai.json")
      : auto
        ? store(site.url)
        : join(root, "active.json");
  const tmp = path + "." + process.pid;
  writeFileSync(tmp, JSON.stringify(site), { mode: 0o600, flag: "wx" });
  renameSync(tmp, path);
  return site;
}
export function installer(site) {
  const route = "/" + randomBytes(18).toString("hex") + "/web-agent.user.js";
  const server = http.createServer((req, res) => {
    if (
      req.headers.host !== "127.0.0.1:43183" ||
      (req.url !== route && req.url !== route + ".txt") ||
      !["GET", "HEAD"].includes(req.method)
    ) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      "Content-Type": req.url.endsWith(".txt")
        ? "text/plain; charset=utf-8"
        : "application/javascript; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(render(site));
  });
  server.listen(43183, "127.0.0.1", () =>
    console.log(
      "Safari 安装链接（10 分钟内有效，勿分享）\nhttp://127.0.0.1:43183" +
        route,
    ),
  );
  setTimeout(() => server.close(), 600000).unref();
}
