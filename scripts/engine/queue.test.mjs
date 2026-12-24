import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

process.env.USERPROFILE = process.env.HOME = mkdtempSync(join(tmpdir(), "router-queue-"));
const mx = "https://example.invalid/app";
const { connect } = await import("./site.mjs");
const { queue } = await import("./queue.mjs");
connect(mx, "gemini", { usePreset: true });
const parse = (r) => JSON.parse(r.content[0].text);

test("占用时等待，按优先级派发，同级先进先出，支持取消和并发", async () => {
  let occupied = true;
  const pending = [];
  const q = queue(
    {
      status: () => ({ active: pending.map(() => ({ state: "sent" })) }),
      ask: (a) => new Promise((resolve) => pending.push({ ...a, resolve })),
    },
    async () => occupied,
    5,
  );
  const add = (prompt, priority) =>
    parse(q.submit({ target: mx, prompt, priority })).jobId;
  const low = add("low", 0);
  const cancel = add("cancel", 1);
  const high = add("first", 2);
  add("second", 2);
  add("third", 1);
  add("fourth", 1);
  await wait(20);
  assert.equal(pending.length, 0);
  assert.equal(
    parse(q.read({ jobId: cancel, cancel: true })).state,
    "cancelled",
  );
  occupied = false;
  await wait(30);
  assert.deepEqual(
    pending.map((j) => j.prompt),
    ["first", "second", "third", "fourth"],
  );
  assert.throws(() => q.read({ jobId: high, cancel: true }));
  assert.equal(parse(q.read({ jobId: low })).state, "queued");
  pending.shift().resolve({ content: [{ type: "text", text: "answer" }] });
  await wait(30);
  assert.equal(parse(q.read({ jobId: high })).result.content[0].text, "answer");
  assert.equal(pending.at(-1).prompt, "low");
  for (const task of pending) task.resolve({ isError: true });
  await wait(10);
  assert.equal(parse(q.read({ jobId: low })).state, "failed");
  assert.throws(() => add("invalid", 3));
  assert.throws(() =>
    q.submit({ target: mx, prompt: "x", uploadNames: ["x"] }),
  );
});

test("等待超时不会派发，会话 ID 校验先于排队", async (t) => {
  let sent = 0;
  const q = queue(
    {
      status: () => ({ active: [] }),
      ask: () => {
        sent++;
      },
    },
    async () => true,
    5,
  );
  const args = { target: mx, prompt: "check" };
  assert.throws(() => q.submit({ ...args, sessionId: "stale" }), /失效/);
  assert.throws(() => q.submit({ ...args, keepSession: "true" }));
  const { jobId } = parse(q.submit(args));
  const future = Date.now() + 901000;
  t.mock.method(Date, "now", () => future);
  await wait(30);
  assert.equal(parse(q.read({ jobId })).state, "expired");
  assert.equal(sent, 0);
});

test("已取消的记录不占排队名额，派发前重新检查会话", async () => {
  let state = "waiting",
    calls = 0;
  const q = queue(
    {
      status: () => ({ active: [{ session: "a", target: mx, state }] }),
      ask: () => {
        calls++;
        return { content: [] };
      },
    },
    async () => false,
    5,
  );
  const args = { target: mx, prompt: "check" };
  for (let i = 0; i < 33; i++) {
    const { jobId } = parse(q.submit(args));
    q.read({ jobId, cancel: true });
  }
  const { jobId } = parse(q.submit({ ...args, sessionId: "a" }));
  state = "sent";
  await wait(25);
  assert.equal(calls, 0);
  state = "waiting";
  await wait(25);
  assert.equal(calls, 1);
  assert.equal(parse(q.read({ jobId })).state, "done");
});

test("低优先级任务等三分钟后排在新紧急任务前", async () => {
  const { rank } = await import("./queue.mjs");
  const now = 180000;
  assert.ok(
    rank({ priority: 0, created: 0 }, now) >
      rank({ priority: 2, created: now }, now),
  );
});

test("取消等待中的同步客户端请求时返回明确错误", async () => {
  const web = { status: () => ({ active: [] }) };
  const q = queue(web, async () => true, 5);
  const pending = q.run({ target: mx, prompt: "check" }, "a");
  const [{ jobId }] = q.list("a");
  q.read({ jobId, cancel: true }, "a");
  const result = await pending;
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /未发送/);
});

test("编号重试复用首轮，跨工作区互不影响，取消唤醒等候者", async () => {
  const q = queue({ status: () => ({ active: [] }) }, async () => true, 5);
  const data = {
    requestId: "issue-42-r1",
    profile: "gemini-web",
    role: "reviewer",
    prompt: "review",
  };
  const first = parse(q.submit(data, "one"));
  const { jobId } = first;
  const repeated = parse(
    q.submit(
      {
        prompt: "review",
        role: "reviewer",
        profile: data.profile,
        requestId: data.requestId,
      },
      "one",
    ),
  );
  assert.equal(repeated.jobId, jobId);
  assert.equal(repeated.reused, true);
  assert.throws(() => q.submit({ ...data, prompt: "changed" }, "one"), /编号/);
  const other = parse(q.submit(data, "two"));
  assert.notEqual(other.jobId, jobId);
  assert.equal(
    parse(await q.read({ jobId, waitMs: 5 }, "one")).state,
    "queued",
  );
  const waiting = q.read({ jobId, waitMs: 10000 }, "one");
  q.read({ jobId, cancel: true }, "one");
  assert.equal(parse(await waiting).state, "cancelled");
  assert.equal(parse(q.submit(data, "one")).state, "cancelled");
  q.read({ jobId: other.jobId, cancel: true }, "two");
});

test("复审不允许换目标、混入角色、越权附带模型或引用已过期的任务", () => {
  const q = queue({ status: () => ({ active: [] }) });
  const add = (args) => q.submit({ prompt: "test", ...args });
  assert.throws(() => add({ target: mx, profile: "gemini-web" }), /指定一个/);
  assert.throws(() => add({ replyTo: "old", role: "reviewer" }), /角色/);
  assert.throws(() => add({ replyTo: "old", effort: "high" }), /配置/);
  assert.throws(() => add({ profile: "gemini-web", role: "missing" }), /角色/);
  assert.throws(() => add({ replyTo: "old" }), /失效/);
  assert.throws(() => add({ target: mx, requestId: "bad id" }), /编号/);
  assert.throws(() => q.read({ jobId: "x", waitMs: 11000 }), /10000/);
  assert.equal(q.size(), 0);
});

test("排队中的追问占用会话，取消后才能关闭", () => {
  let closed = false;
  const q = queue({
    status: () => ({
      active: [
        { target: mx, session: "a", lastJobId: "first", state: "waiting" },
      ],
    }),
    close: () => {
      closed = true;
    },
  });
  const { jobId } = parse(
    q.submit({ replyTo: "first", prompt: "review" }, "alpha"),
  );
  assert.throws(() => q.close("a", "alpha"), /追问/);
  assert.equal(closed, false);
  q.read({ jobId, cancel: true }, "alpha");
  q.close("a", "alpha");
  assert.equal(closed, true);
});
