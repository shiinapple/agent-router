import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once, EventEmitter } from "node:events";

process.env.USERPROFILE = process.env.HOME = mkdtempSync(join(tmpdir(), "router-session-"));
const mx = "https://example.invalid/app";
const { select, connect } = await import("./site.mjs");
const { router, webDefaults } = await import("./router.mjs");
const { broker } = await import("./tasks.mjs");
const site = connect(mx, "gemini", { usePreset: true });

test("网页默认保留，单轮、下载和手动站点例外", () => {
  assert.equal(webDefaults({}, mx).keepSession, true);
  assert.equal(webDefaults({ keepSession: false }, mx).keepSession, false);
  for (const receive of ["docx", "pdf"])
    assert.equal(webDefaults({ receive }, mx).keepSession, undefined);
  const manual = select("https://manual.invalid/app", "generic");
  assert.equal(webDefaults({}, manual.url).keepSession, undefined);
});

test(
  "同一任务三轮只打开一次，独立任务另开，失效不重发",
  { timeout: 6000 },
  async (t) => {
    const events = new EventEmitter();
    const tabs = [];
    const port = 43189;
    const web = broker({
      port,
      open(url) {
        tabs.push(url.split("#web-agent=")[1]);
        events.emit("opened");
      },
    });
    const routes = router(web);
    t.after(() => routes.dispose());
    const ask = (opts = {}) =>
      routes.call("ask_agent", {
        profile: "gemini-web",
        prompt: "test",
        role: "reviewer",
        ...opts,
      });
    async function turn(opts, index) {
      const ready = opts.sessionId ? null : once(events, "opened");
      const result = ask(opts);
      if (ready) await ready;
      const rpc = (path, body) =>
        fetch("http://127.0.0.1:" + port + "/" + path, {
          method: body ? "POST" : "GET",
          headers: {
            "X-Bridge-Key": site.key,
            "X-Web-Task": tabs[index],
            "X-Bridge-Version": "0.6.1",
          },
          body: body && JSON.stringify(body),
        });
      const job = await (await rpc("poll")).json();
      assert.equal(job.follow, Boolean(opts.sessionId));
      assert.equal(job.keep, opts.keepSession ?? true);
      if (job.follow) assert.equal(job.prompt, "test");
      await rpc("reply", { id: job.id, text: "ok" });
      return (await result).content[0].text;
    }
    const first = await turn({}, 0);
    const sessionId = first.match(/会话 ID (.+)$/)[1];
    await assert.rejects(ask({ sessionId, role: "coder" }), /配置/);
    assert.equal(await turn({ sessionId }, 0), first);
    assert.equal(await turn({ sessionId, keepSession: false }, 0), "ok");
    await assert.rejects(ask({ sessionId }), /失效/);
    assert.equal(tabs.length, 1);
    assert.equal(await turn({ keepSession: false }, 1), "ok");
    assert.equal(tabs.length, 2);
    assert.equal(web.status().active.length, 0);
  },
);

test(
  "后台停滞只提示优先级最高的标签，进度恢复后交给下一项",
  { timeout: 5000 },
  async (t) => {
    const port = 43190;
    const tabs = [];
    const events = new EventEmitter();
    const web = broker({
      port,
      open: (url) => {
        tabs.push(url.split("=")[1]);
        events.emit("open");
      },
    });
    const opened = once(events, "open");
    const tasks = [0, 2].map((priority) =>
      web.ask({ target: mx, prompt: "test", keepSession: true }, false, {
        priority,
        root: String(priority),
      }),
    );
    await opened;
    async function call(index, path, id, body) {
      const res = await fetch("http://127.0.0.1:" + port + "/" + path, {
        headers: {
          "X-Web-Task": tabs[index],
          "X-Bridge-Key": site.key,
          "X-Bridge-Version": "0.8.0",
          "X-Hidden": "1",
          "X-Progress": "2",
          "X-Job-ID": id ?? "",
        },
        method: body ? "POST" : "GET",
        body: body && JSON.stringify(body),
      });
      return res.json();
    }
    const jobs = await Promise.all([call(0, "poll"), call(1, "poll")]);
    let future = Date.now() + 46000;
    t.mock.method(Date, "now", () => future);
    assert.equal(web.status("2").active[0].attention, "foreground");
    assert.equal(web.status("0").active[0].attention, undefined);
    await call(1, "progress", jobs[1].id);
    assert.equal(web.status("0").active[0].attention, "foreground");
    for (const [i, j] of jobs.entries()) {
      await call(i, "check", j.id);
      const sent = await call(i, "sent", j.id);
      if (i === 1) {
        future = sent.deadline - 1;
        assert.equal((await call(i, "progress", j.id)).stage, "sent");
        future++;
        const recovery = await call(i, "progress", j.id);
        assert.equal(recovery.stage, "recovering");
        assert.equal(recovery.deadline, sent.deadline + 300000);
      }
      await call(i, "reply", j.id, { id: j.id, text: "OK" });
    }
    await Promise.all(tasks);
    const [low, high] = web.status().active;
    assert.throws(() => web.close(low.session, "2"));
    assert.equal(web.evict(new Set([low.session])), true);
    assert.equal(web.status("2").active.length, 0);
    assert.ok(high.session !== low.session);
    web.close(low.session, "0");
  },
);

test(
  "端口探测后被占用时保留原任务，释放后只开一次网页",
  { timeout: 6000 },
  async (t) => {
    const { createServer } = await import("node:net");
    const { queue } = await import("./queue.mjs");
    const { setTimeout: delay } = await import("node:timers/promises");
    const blocker = createServer((s) => s.end());
    blocker.listen(0, "127.0.0.1");
    await once(blocker, "listening");
    const port = blocker.address().port;
    t.after(() => blocker.close());
    const tabs = [];
    const web = broker({ port, open: (url) => tabs.push(url.split("=")[1]) });
    let probes = 0;
    const retried = new EventEmitter();
    const secondProbe = once(retried, "retry");
    const q = queue(
      web,
      async () => {
        // Deliberately miss the first collision, then pause further dispatch.
        if (++probes === 1) return false;
        retried.emit("retry");
        return blocker.listening;
      },
      15,
    );
    const data = (reply) => JSON.parse(reply.content[0].text);
    const { jobId } = data(
      q.submit({ target: mx, prompt: "review", keepSession: false }),
    );
    await secondProbe;
    assert.equal(data(q.read({ jobId })).state, "queued");
    assert.equal(tabs.length, 0);
    assert.ok(probes >= 2);
    blocker.close();
    for (let i = 0; i < 60 && !tabs.length; i++) await delay(20);
    assert.equal(tabs.length, 1);
    const headers = {
      "x-web-task": tabs[0],
      "x-bridge-key": site.key,
      "x-bridge-version": "0.8.0",
      "x-job-id": jobId,
    };
    const base = "http://127.0.0.1:" + port;
    for (const route of ["poll", "check", "sent"]) {
      const res = await fetch(base + "/" + route, { headers });
      assert.equal((await res.json()).id, jobId);
    }
    await fetch(base + "/reply", {
      method: "POST",
      headers,
      body: JSON.stringify({ id: jobId, error: "EADDRINUSE" }),
    });
    assert.equal(data(await q.read({ jobId, waitMs: 2000 })).state, "failed");
    assert.equal(tabs.length, 1);
  },
);
