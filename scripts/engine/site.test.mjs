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
