import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { browserCommand, pipeName, python } from "./platform.mjs";

test("浏览器固定到选定程序，网址保持单一参数", () => {
  const url = "https://example.invalid/app#web-agent=a&b";
  const env = { AGENT_ROUTER_BROWSER: "D:\\Web Tools\\firefox.exe" };
  assert.deepEqual(browserCommand(url, "darwin", env),
    ["/usr/bin/open", ["-g", "-a", "Safari", url]]);
  assert.deepEqual(browserCommand(url, "win32", env), [env.AGENT_ROUTER_BROWSER, [url]]);
  assert.match(browserCommand(url, "win32", {})[0], /msedge\.exe$/);
  assert.deepEqual(browserCommand(url, "linux", {}), ["/usr/bin/firefox", [url]]);
  assert.throws(() => browserCommand(url, "linux", { AGENT_ROUTER_BROWSER: "firefox" }));
  assert.throws(() => browserCommand("file:///test"));
  assert.ok(pipeName("a").startsWith("\\\\.\\pipe\\agent-router-"));
  assert.notEqual(pipeName("a"), pipeName("b"));
});

test("中文 Word 生成及下载校验", {
  skip: spawnSync(python, ["--version"]).status !== 0,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "router files-"));
  process.env.AGENT_ROUTER_DOWNLOADS = dir;
  const { saveText, collect } = await import("./files.mjs");
  const id = "audit-1234567890";
  const wanted = id + ".docx";
  saveText(id + ".md", "BEGIN-" + id + "\n中文\nEND-" + id, true, dir);
  const check = spawnSync(python, ["-I", "-m", "zipfile", "-t", join(dir, wanted)]);
  assert.equal(check.status, 0, check.stderr?.toString());
  const out = await collect({ wanted, before: new Set() }, join(dir, "outputs"));
  assert.deepEqual(readFileSync(out), readFileSync(join(dir, wanted)));
});
