import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  utimesSync,
  existsSync,
} from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { acquireStartup } from "./startup.mjs";
import { shared, socketPath, lockPath } from "./shared.mjs";

const root = mkdtempSync(join(tmpdir(), "startup-"));
process.env.USERPROFILE = process.env.HOME = root;
const age = (path) => utimesSync(path, 1, 1);

test("旧版空锁超时可恢复，有活跃进程的锁不因超时失效", () => {
  const lock = join(root, "legacy");
  mkdirSync(lock);
  assert.equal(acquireStartup(lock), null);
  age(lock);
  const release = acquireStartup(lock);
  assert.equal(typeof release, "function");
  age(lock);
  assert.equal(acquireStartup(lock), null);
  release();
  assert.equal(existsSync(lock), false);
});

test("已退出的调度进程留下的锁自动恢复", () => {
  const lock = join(root, "crashed");
  mkdirSync(lock);
  writeFileSync(join(lock, "owner-99999999"), "");
  const release = acquireStartup(lock);
  assert.equal(typeof release, "function");
  release();
});

test("连接断开时不重发已提交的请求，也不单独探活", async (t) => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    req.resume();
    req.on("end", () => {
      if (
        req.url === "/status" &&
        requests.filter((v) => v === "/status").length === 2
      )
        res.end(JSON.stringify({ value: { jobs: [] } }));
      else res.destroy();
    });
  });
  server.listen(socketPath());
  await once(server, "listening");
  t.after(() => server.close());
  await assert.rejects(shared().submit({ prompt: "local test" }));
  assert.deepEqual(requests, ["/submit"]);
  await assert.rejects(shared().read({ jobId: "test", cancel: true }));
  assert.deepEqual(await shared().status(), { jobs: [] });
  assert.deepEqual(requests, ["/submit", "/read", "/status", "/status"]);
});

test(
  "启动残锁与空闲退出后，同一客户端可重新查询工作区",
  { timeout: 15000 },
  async () => {
    const { cpSync, readFileSync } = await import("node:fs");
    const { pathToFileURL } = await import("node:url");
    const { setTimeout: wait } = await import("node:timers/promises");
    const engine = join(root, "short-idle");
    cpSync(new URL("./", import.meta.url), engine, { recursive: true });
    const path = join(engine, "worker.mjs");
    const code = readFileSync(path, "utf8")
      .replace("used > 60000", "used > 100")
      .replace("}, 15000)", "}, 30)");
    assert.ok(code.includes("used > 100") && code.includes("}, 30)"));
    writeFileSync(path, code);
    const lock = lockPath(socketPath());
    mkdirSync(lock);
    age(lock);
    const client = (
      await import(pathToFileURL(join(engine, "shared.mjs")))
    ).shared();
    for (let i = 0; i < 2; i++) {
      const status = await client.status();
      assert.deepEqual(status.jobs, []);
      for (let n = 0; n < 100 && existsSync(socketPath()); n++) await wait(25);
      assert.equal(existsSync(socketPath()), false);
    }
  },
);
