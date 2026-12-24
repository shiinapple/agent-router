// Real stdio and IPC, private scheduler, simulated browser. No real browser launch.
import test from "node:test";
import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const home = mkdtempSync(join(tmpdir(), "router-recovery-"));
process.env.HOME = process.env.USERPROFILE = home;
delete process.env.AGENT_ROUTER_OUTPUTS;
const engine = join(home, "engine");
const log = join(home, "opened");
const target = "https://recovery.invalid/";
const { connect } = await import("./site.mjs");
const site = connect(target, "generic");
const read = file => readFileSync(file, "utf8");
const tickets = () => existsSync(log) ? read(log).trim().split("\n") : [];

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "exit");
  child.kill("SIGKILL");
  await closed;
}

function client(t, workspace) {
  const cwd = join(home, workspace);
  mkdirSync(cwd, { recursive: true });
  const child = spawn(process.execPath, [join(engine, "bridge.mjs")], {
    cwd, stdio: ["pipe", "pipe", "inherit"],
  });
  t.after(() => stop(child));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function call(name, args = {}) {
    child.stdin.write(JSON.stringify({
      jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args },
    }) + "\n");
    const msg = JSON.parse((await lines.next()).value);
    assert.equal(msg.id, id);
    if (msg.error) throw Error(msg.error.message);
    return JSON.parse(msg.result.content[0].text);
  }
  return {
    call, stop: () => stop(child),
    submit: args => call("submit_web_task", { target, prompt: "test", ...args }),
    result: (jobId, extra = {}) => call("web_task_result", { jobId, ...extra }),
    status: () => call("web_agent_status"),
  };
}

async function scheduler(t) {
  const worker = fork(join(engine, "worker.mjs"), [], { cwd: home });
  t.after(() => stop(worker));
  const [ready] = await once(worker, "message", { signal: AbortSignal.timeout(8000) });
  assert.equal(ready, "ready");
  return worker;
}

test("恢复与隔离集成流程", { timeout: 35000 }, async t => {
  const blocker = createServer(s => s.end());
  blocker.listen(0, "127.0.0.1");
  await once(blocker, "listening");
  t.after(() => { if (blocker.listening) blocker.close(); });
  const port = blocker.address().port;
  cpSync(new URL("./", import.meta.url), engine, { recursive: true });
  for (const name of ["queue", "tasks", "worker"]) {
    const file = join(engine, name + ".mjs");
    let src = read(file).replaceAll("43182", String(port));
    if (name === "worker") {
      assert.ok(src.includes("const web = broker();"));
      src = 'import { appendFileSync } from "node:fs";\n' + src.replace(
        "const web = broker();",
        'const web = broker({open: url => appendFileSync("opened", url.split("=")[1] + "\\n")});',
      ) + '\nif (server.listening) process.send("ready");\n';
    }
    writeFileSync(file, src);
  }
  const worker = await scheduler(t);
  let a = client(t, "alpha");
  const b = client(t, "beta");
  const request = { requestId: "recover-1", keepSession: true };
  const { jobId } = await a.submit(request);
  await t.test("异步提交：端口被占时先拿到任务号，尚未打开网页", async () => {
    assert.ok(jobId);
    assert.equal((await a.result(jobId)).state, "queued");
    assert.equal(tickets().length, 0);
  });
  await t.test("隔离：另一工作区不能列出、读取、取消或追问此任务", async () => {
    assert.deepEqual((await b.status()).jobs, []);
    await assert.rejects(b.result(jobId), /不存在/);
    await assert.rejects(b.result(jobId, { cancel: true }), /不存在/);
    await assert.rejects(b.call("submit_web_task", { replyTo: jobId, prompt: "other" }), /失效|不存在/);
    assert.equal((await a.result(jobId)).state, "queued");
  });
  await t.test("排队断线：强制结束客户端后重连，同一请求只保留一项", async () => {
    await a.stop();
    a = client(t, "alpha");
    const retry = await a.submit(request);
    assert.equal(retry.jobId, jobId);
    assert.equal(retry.reused, true);
    assert.equal((await a.status()).jobs.length, 1);
  });
  blocker.close();
  for (let i = 0; !tickets().length && i < 120; i++) await wait(50);
  assert.equal(tickets().length, 1);
  const rpc = async (route, id, text) => {
    const response = await fetch("http://127.0.0.1:" + port + "/" + route, {
      headers: { "x-web-task": tickets()[0], "x-bridge-key": site.key,
        "x-bridge-version": "0.8.0", "x-job-id": id },
      method: text ? "POST" : "GET",
      body: text && JSON.stringify({ id, text }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await rpc("poll", jobId)).id, jobId);
  await rpc("check", jobId);
  await rpc("sent", jobId);
  await t.test("发送后断线：新客户端接管原任务，浏览器不能二次领取", async () => {
    await a.stop();
    a = client(t, "alpha");
    const state = await a.result(jobId);
    assert.equal(state.stage, "sent");
    assert.equal(state.sent, true);
    assert.deepEqual(await rpc("poll", jobId), {});
    assert.equal((await a.submit(request)).jobId, jobId);
    assert.deepEqual((await b.status()).active, []);
    assert.equal(tickets().length, 1);
  });
  await t.test("离线完成：客户端退出期间收到回复，重连能取回且重复回传不覆盖", async () => {
    await a.stop();
    await rpc("reply", jobId, "original");
    await rpc("reply", jobId, "duplicate");
    a = client(t, "alpha");
    const done = await a.result(jobId, { waitMs: 2000 });
    assert.equal(done.state, "done");
    assert.match(done.result.content[0].text, /^original/);
    assert.equal(done.canReply, true);
    await assert.rejects(b.result(jobId), /不存在/);
    await assert.rejects(b.call("submit_web_task", { replyTo: jobId, prompt: "other" }), /失效|不存在/);
  });
  await t.test("重连追问：沿用原会话与标签，旧回复不能串入新一轮", async () => {
    const next = await a.call("submit_web_task", { replyTo: jobId, prompt: "follow" });
    let task;
    for (let i = 0; i < 80 && !task?.id; i++) {
      await wait(30);
      task = await rpc("poll", next.jobId);
    }
    assert.equal(task.id, next.jobId);
    assert.equal(task.follow, true);
    await rpc("reply", jobId, "late");
    await rpc("check", next.jobId);
    await rpc("sent", next.jobId);
    await rpc("reply", next.jobId, "second");
    const result = await a.result(next.jobId, { waitMs: 2000 });
    assert.match(result.result.content[0].text, /^second/);
    assert.equal(tickets().length, 1);
  });
  await t.test("调度进程重启边界：旧任务不可恢复，查询明确报失效且不自动重发", async () => {
    await stop(worker);
    await scheduler(t);
    assert.deepEqual((await a.status()).jobs, []);
    await assert.rejects(a.result(jobId), /不存在|过期/);
    assert.equal(tickets().length, 1);
  });
});
