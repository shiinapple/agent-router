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
  skip: spawnSync(python, ["--version"]).status !== 0 && "未找到可用的 Python 3",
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

test("本机模拟 API 验证环境变量认证及密钥脱敏", async t => {
  const { createServer } = await import("node:http");
  const { once } = await import("node:events");
  const { validate, generate } = await import("./providers.mjs");
  const env = "ROUTER_TEST_ONLY_KEY";
  process.env[env] = "example-test-only";
  const server = createServer((req, res) => {
    req.resume();
    const ok = req.url === "/v1/chat/completions" &&
      req.headers.authorization === "Bearer example-test-only";
    res.writeHead(ok ? 200 : 400);
    res.end(JSON.stringify({ choices: [{ message: { content: "OK example-test-only" } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    delete process.env[env];
  });
  const profile = validate("demo", {
    protocol: "chat", model: "demo", auth: "env", env,
    url: "http://127.0.0.1:" + server.address().port + "/v1",
  });
  assert.equal(await generate("demo", profile, "test", []), "OK [已隐藏]");
});

test("Chrome 必须显式选择，三端均保持完整任务网址", () => {
  const env = { AGENT_ROUTER_BROWSER: "chrome", ProgramFiles: "C:\\Program Files" };
  const url = "https://example.invalid/chat#web-agent=example";
  assert.deepEqual(browserCommand(url, "darwin", env),
    ["/usr/bin/open", ["-g", "-a", "Google Chrome", url]]);
  assert.deepEqual(browserCommand(url, "win32", env),
    ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [url]]);
  const [file, args] = browserCommand(url, "linux", env);
  assert.match(file, /google-chrome(-stable)?$/);
  assert.deepEqual(args, [url]);
  assert.equal(browserCommand(url, "darwin", {})[1][2], "Safari");
});

test("附件：多文件按顺序取快照，拒绝跨目录、错误站点、重复文件和超额", async () => {
  const { writeFileSync } = await import("node:fs");
  const { prepareMany } = await import("./files.mjs");
  const dir = mkdtempSync(join(tmpdir(), "router-attachment-"));
  const target = "https://files.invalid/";
  const send = uploadNames => prepareMany({ target, uploadNames }, target, dir);
  writeFileSync(join(dir, "a.md"), "甲");
  writeFileSync(join(dir, "b.txt"), "乙");
  const { files } = send(["b.txt", "a.md"]);
  writeFileSync(join(dir, "b.txt"), "changed");
  assert.deepEqual(files.map(f => Buffer.from(f.base64, "base64").toString()), ["乙", "甲"]);
  assert.throws(() => send(["../a.md"]), /单个文件/);
  assert.throws(() => send(["a.md", "a.md"]), /不重复/);
  assert.throws(() => prepareMany({ target, uploadNames: ["a.md"] }, "https://other.invalid/", dir), /未批准/);
  writeFileSync(join(dir, "big.txt"), Buffer.alloc(5 * 1024 * 1024));
  assert.throws(() => send(["big.txt", "a.md"]), /合计超过/);
});

test("收件：保存完整的 Markdown、CSV、TXT，拒绝截断或覆盖已有文件", async () => {
  const { saveText } = await import("./files.mjs");
  const dir = mkdtempSync(join(tmpdir(), "router-save-"));
  const id = "audit-123456789a";
  for (const ext of ["md", "csv", "txt"]) {
    const save = text => saveText(id + "." + ext, text, false, dir);
    assert.throws(() => save("BEGIN-" + id + "\n不完整"), /边界/);
    const full = "BEGIN-" + id + "\n完整\nEND-" + id;
    assert.equal(readFileSync(save(full), "utf8"), "完整\n");
    assert.throws(() => save(full), { code: "EEXIST" });
  }
});
