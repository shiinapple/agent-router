import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { randomBytes, createHmac } from "node:crypto";
import { state as root } from "./platform.mjs";
import { join } from "node:path";
import { aliases, capabilities, normalizeFeatures } from "./adapters/catalog.mjs";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { configure, settings } from "./providers.mjs";
import http from "node:http";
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
    Object.keys(overrides).some((k) => k !== "fileInput" && !Object.hasOwn(profiles[profile], k))
  )
    throw Error("无效选择器配置");
  const selectors = { ...profiles[profile], ...overrides };
  for (const k of new Set([...Object.keys(profiles.gemini), ...Object.keys(selectors)]))
    if (
      typeof selectors[k] !== "string" ||
      !selectors[k].trim() ||
      selectors[k].length > 2000
    )
      throw Error("缺少选择器 " + k);
  return { url: u.href, profile, selectors };
}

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
  const site = load(store(url)) ?? load(path);
  return site?.url === url ? site : null;
}
export function sites() {
  const files = [path];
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
  publicSite.supports = cap.features;
  publicSite.auto = cap.automatic;
  publicSite.picker = cap.picker;
  const title =
    site.profile +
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
  return connect(data.url, data.profile ?? "generic", data);
}
export function connect(url, profile, options = {}) {
  const site = config(url, profile, options.selectors);
  if (options.usePreset !== undefined && typeof options.usePreset !== "boolean")
    throw Error("usePreset 必须是布尔值");
  const features = normalizeFeatures(options.features);
  const name = options.alias ?? site.profile + "-web";
  const existing = settings().profiles[name];
  if (!existing) configure(name, { protocol: "web", url: site.url });
  else if (existing.protocol !== "web" || existing.url !== site.url)
    throw Error("别名已被占用，请指定其他 alias");
  return select(site.url, site.profile, true, site.selectors, options.usePreset, features);
}
export function select(url, profile, auto = false, overrides = {}, usePreset = false, features) {
  const configData = config(url, profile, overrides);
  if (features !== undefined) configData.features = normalizeFeatures(features);
  if (usePreset === true) configData.usePreset = true;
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
    auto ? store(site.url) : join(root, "active.json");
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
      "浏览器安装链接（10 分钟内有效，勿分享）\nhttp://127.0.0.1:43183" +
        route,
    ),
  );
  setTimeout(() => server.close(), 600000).unref();
}
