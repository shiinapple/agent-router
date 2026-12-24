import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.USERPROFILE = process.env.HOME = mkdtempSync(join(tmpdir(), "router-sites-"));
const { connect, current, fromFile, render } = await import("./site.mjs");
const { settings } = await import("./providers.mjs");
const { capabilities } = await import("./adapters/catalog.mjs");

test("首次安装没有目的站点，重复配对不改变密钥，别名不能改发", () => {
  assert.deepEqual(settings().profiles, {});
  const url = "https://first.invalid/app";
  const site = connect(url, "gemini");
  assert.equal(settings().profiles["gemini-web"].url, url);
  assert.equal(connect(url, "gemini").key, site.key);
  assert.equal(capabilities(site).picker, "current");
  assert.throws(() => connect("https://other.invalid/", "gemini"), /别名/);
  assert.equal(current("https://other.invalid/"), null);
  assert.equal(current(url).key, site.key);
});

test("只覆盖发送按钮，保留模板其余字段，档位按本机配置启用", () => {
  const path = join(process.env.HOME, "my-site.json");
  const url = "https://example.org/chat";
  writeFileSync(path, JSON.stringify({
    url, profile: "chat", alias: "second", usePreset: true,
    selectors: { send: "#submit" },
  }));
  const site = fromFile(path);
  assert.equal(site.selectors.send, "#submit");
  assert.match(site.selectors.editor, /prompt-textarea/);
  assert.equal(capabilities(current(url)).picker, "chat");
  assert.equal(settings().profiles.second.url, url);
  assert.ok(render(site).includes(url + "*"));
  assert.ok(!render(site).includes("first.invalid"));
});

test("声明站点能力：只允许勾选项，修改能力后旧配对失效", async () => {
  const { webDefaults, router } = await import("./router.mjs");
  const url = "https://small.invalid/";
  const alias = "minimal";
  const site = connect(url, "generic", { alias, features: [] });
  assert.equal(webDefaults({}, url).keepSession, undefined);
  const cap = capabilities(site);
  assert.deepEqual(cap.features, { send: true, reply: false, upload: false,
    followUp: false, pdf: false, docx: false, model: false });
  assert.equal(cap.files, false);
  assert.equal(cap.declared, true);
  assert.deepEqual(router({}).list().profiles.find(p => p.name === alias).features, cap.features);
  assert.throws(() => connect(url, "generic", { alias, features: ["unknown"] }), /features/);
  assert.throws(() => connect(url, "generic", { alias, features: ["followUp"] }), /reply/);
  assert.equal(current(url).key, site.key);
  const changed = connect(url, "generic", { alias, features: ["upload"], selectors: { fileInput: "#upload" } });
  assert.notEqual(site.key, changed.key);
  assert.equal(capabilities(changed).files, true);
  assert.equal(capabilities(changed).features.reply, false);
  assert.ok(render(changed).includes("#upload"));
});

test("缺少可选功能：同步和异步入口均在读取附件、派发前拒绝，不静默降级", async () => {
  const { queue } = await import("./queue.mjs");
  const { broker } = await import("./tasks.mjs");
  const target = "https://limited.invalid/";
  connect(target, "generic", { alias: "limited", features: ["reply"] });
  const web = broker({ open: () => assert.fail("不应打开页面") });
  const q = queue(web, async () => true);
  for (const [extra, reason] of [
    [{ uploadNames: ["missing.txt"] }, /不支持上传/],
    [{ keepSession: true }, /多轮/],
    [{ receive: "pdf" }, /下载 pdf/],
    [{ receive: "docx" }, /下载 docx/],
    [{ model: "unknown" }, /仅支持当前模型/],
  ]) {
    const args = { target, prompt: "test", ...extra };
    assert.throws(() => q.submit(args), reason);
    assert.throws(() => web.ask(args), reason);
  }
  assert.equal(q.size(), 0);
  assert.equal(web.status().active.length, 0);
  const { jobId } = JSON.parse(q.submit({ target, prompt: "test" }).content[0].text);
  await q.read({ jobId, cancel: true });
});
