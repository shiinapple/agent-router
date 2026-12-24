// Real stdio clients and scheduler on a private test port. No browser or live profile.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { createInterface } from "node:readline";
import {
  mkdtempSync,
  cpSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
const home = mkdtempSync(join(tmpdir(), "test-router-"));
process.env.USERPROFILE = process.env.HOME = home;
const engine = join(home, "engine");
const mx = "https://example.invalid/app";
const { connect } = await import("./site.mjs");
const site = connect(mx, "gemini", { usePreset: true });
const read = (path) => readFileSync(path, "utf8");

test(
  "两个工作区共享优先队列、隔离附件和会话、支持客户端重连",
  { timeout: 40000 },
  async (t) => {
    const blocker = createServer((s) => s.end());
    blocker.listen(0, "127.0.0.1");
    await once(blocker, "listening");
    const port = blocker.address().port;
    t.after(() => blocker.close());
    cpSync(new URL("./", import.meta.url), engine, { recursive: true });
    for (const name of ["tasks", "queue", "worker", "shared"]) {
      const file = join(engine, name + ".mjs");
      let source = read(file).replaceAll("43182", String(port));
      if (name === "tasks") {
        source =
          'import { appendFileSync } from "node:fs";\n' +
          source.replace(
            /const launch = [\s\S]*?const output =/,
            'const launch = url => appendFileSync(process.env.HOME+"/tabs",url+"\\n");\nconst output =',
          );
        assert.ok(!source.includes("/usr/bin/open"));
      }
      if (name === "worker")
        source = "setTimeout(()=>process.exit(),45000).unref();\n" + source;
      writeFileSync(file, source);
    }
    const client = (name) => {
      const cwd = join(home, name);
      mkdirSync(join(cwd, "outputs"), { recursive: true });
      const child = spawn(process.execPath, [join(engine, "bridge.mjs")], {
        cwd,
        env: { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: tmpdir() },
        stdio: ["pipe", "pipe", "inherit"],
      });
      t.after(() => child.stdin.end());
      const lines = createInterface({ input: child.stdout })[
        Symbol.asyncIterator
      ]();
      let id = 0;
      return async (name, args = {}) => {
        child.stdin.write(
          JSON.stringify({
            id: ++id,
            method: "tools/call",
            params: { name, arguments: args },
          }) + "\n",
        );
        const msg = JSON.parse((await lines.next()).value);
        if (msg.error) throw Error(msg.error.message);
        if (name === "ask_agent") return msg.result.content[0].text;
        return JSON.parse(msg.result.content[0].text);
      };
    };
    async function cli(name, cmd, arg) {
      const child = spawn(
        process.execPath,
        [
          join(engine, "agent.mjs"),
          cmd,
          ...(typeof arg === "string" ? [arg] : []),
        ],
        {
          cwd: join(home, name),
          env: { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: tmpdir() },
          stdio: ["pipe", "pipe", "inherit"],
        },
      );
      let output = "";
      child.stdout.on("data", (b) => {
        output += b;
      });
      const closed = once(child, "close");
      child.stdin.end(
        typeof arg === "object" ? JSON.stringify(arg) + "\n" : "",
      );
      assert.equal((await closed)[0], 0);
      return JSON.parse(output);
    }
    const a = client("alpha"),
      b = client("beta");
    const upload = join(home, "alpha/outputs/a.txt");
    writeFileSync(upload, "alpha");
    const submit = (call, params) =>
      call("submit_web_task", { target: mx, prompt: "hello", ...params });
    const [low, high] = await Promise.all([
      cli("alpha", "submit", {
        profile: "gemini-web",
        role: "reviewer",
        prompt: "review",
        priority: 0,
        uploadNames: ["a.txt"],
        requestId: "review-1",
      }),
      submit(b, { priority: 2, keepSession: false, prompt: "urgent" }),
    ]);
    writeFileSync(upload, "changed");
    await assert.rejects(b("web_task_result", { jobId: low.jobId }), /不存在/);
    assert.equal(existsSync(join(home, "tabs")), false);
    blocker.close();
    const tabs = () =>
      existsSync(join(home, "tabs"))
        ? read(join(home, "tabs"))
            .trim()
            .split("\n")
            .map((u) => u.split("=")[1])
        : [];
    for (let i = 0; tabs().length < 2 && i < 80; i++) await wait(50);
    assert.equal(tabs().length, 2);
    async function rpc(index, path, id = "", body) {
      const response = await fetch("http://127.0.0.1:" + port + "/" + path, {
        headers: {
          "x-web-task": tabs()[index],
          "x-bridge-key": site.key,
          "x-bridge-version": "0.8.0",
          "x-job-id": id,
        },
        method: body ? "POST" : "GET",
        body: body && JSON.stringify(body),
      });
      if (response.status !== 200) return response.status;
      return response.json();
    }
    const first = await rpc(0, "poll"),
      second = await rpc(1, "poll");
    assert.equal(first.id, high.jobId);
    assert.equal(second.id, low.jobId);
    assert.match(second.prompt, /独立审查/);
    assert.equal(Buffer.from(second.file.base64, "base64").toString(), "alpha");
    const uploadPhase = await rpc(1, "uploading", second.id);
    assert.equal(await rpc(1, "uploading", second.id), 409);
    assert.ok(uploadPhase.deadline - Date.now() > 800000);
    async function answer(index, id) {
      assert.equal((await rpc(index, "check", id)).stage, "sending");
      assert.equal(await rpc(index, "check", id), 409);
      assert.equal((await rpc(index, "sent", id)).stage, "sent");
      assert.equal(await rpc(index, "sent", id), 409);
      await rpc(index, "reply", id, { id, text: "OK" });
    }
    await answer(0, first.id);
    await answer(1, second.id);
    const again = client("alpha");
    const done = await again("web_task_result", { jobId: second.id });
    assert.equal(done.canReply, true);
    const sessionId = done.result.content[0].text.split(" ").at(-1);
    await assert.rejects(submit(b, { sessionId }), /失效/);
    const revision = {
      replyTo: second.id,
      prompt: "check update",
      uploadNames: ["a.txt"],
      requestId: "review-2",
    };
    await assert.rejects(b("submit_web_task", revision), /失效/);
    const next = await cli("alpha", "submit", revision);
    assert.equal((await again("submit_web_task", revision)).jobId, next.jobId);
    await assert.rejects(
      again("submit_web_task", { ...revision, prompt: "different" }),
      /编号/,
    );
    await wait(100);
    const follow = await rpc(1, "poll");
    assert.equal(follow.id, next.jobId);
    assert.ok(follow.follow);
    assert.equal(follow.prompt, "check update");
    assert.equal(
      Buffer.from(follow.file.base64, "base64").toString(),
      "changed",
    );
    assert.deepEqual(
      await rpc(1, "reply", second.id, { id: second.id, text: "old" }),
      {},
    );
    const waiter = a("web_task_result", { jobId: follow.id, waitMs: 3000 });
    await answer(1, follow.id);
    assert.equal((await waiter).state, "done");
    await assert.rejects(
      again("submit_web_task", { replyTo: second.id, prompt: "stale" }),
      /失效/,
    );
    const status = await cli("alpha", "status");
    assert.equal(status.jobs.filter((j) => j.canReply).length, 1);
    assert.equal(status.active[0].lastJobId, follow.id);
    assert.equal((await cli("alpha", "result", follow.id)).canReply, true);
    assert.equal(tabs().length, 2);
    assert.equal(
      (await a("web_task_result", { jobId: next.jobId })).state,
      "done",
    );

    // Exercise the real async IPC rejection path as well as local validation.
    const args = { profile: "gemini-web", role: "reviewer", prompt: "review" };
    const routed = a("ask_agent", args);
    for (let i = 0; i < 100 && tabs().length < 3; i++) await wait(30);
    assert.equal(tabs().length, 3);
    const review = await rpc(2, "poll");
    await answer(2, review.id);
    const routeId = (await routed).split(" ").at(-1);
    const followArgs = { ...args, sessionId: routeId };
    await assert.rejects(
      a("ask_agent", { ...followArgs, uploadNames: ["missing.txt"] }),
      /ENOENT|不存在/,
    );
    assert.equal((await a("list_agents")).sessions[0]?.id, routeId);
    const fixed = a("ask_agent", {
      ...followArgs,
      uploadNames: ["a.txt"],
      keepSession: false,
    });
    let turn;
    for (let i = 0; i < 100 && !turn?.id; i++) {
      await wait(30);
      turn = await rpc(2, "poll");
    }
    assert.ok(turn.follow);
    await answer(2, turn.id);
    assert.equal(await fixed, "OK");
    assert.equal(tabs().length, 3);
  },
);
