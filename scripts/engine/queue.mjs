import { randomUUID, createHash } from "node:crypto";
import { connect } from "node:net";
import { current } from "./site.mjs";
import { capabilities, requireFeatures, resolveChoice } from "./adapters/catalog.mjs";
import { prepareMany } from "./files.mjs";
import { webDefaults, resolveProfile } from "./router.mjs";

// Advisory only. A failed bind before a tab opens can safely return to the queue.
export function portBusy() {
  return new Promise((resolve) => {
    const socket = connect(43182, "127.0.0.1");
    const done = (busy) => {
      socket.destroy();
      resolve(busy);
    };
    socket.setTimeout(1000, () => done(true));
    socket.once("connect", () => done(true));
    socket.once("error", (e) => done(e.code !== "ECONNREFUSED"));
  });
}

const reply = (data) => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
});
const field = { type: "string", minLength: 1 };
export const queueTools = [
  {
    name: "submit_web_task",
    description:
      "Start with profile plus optional role, or target. For follow-ups pass only replyTo (last successful jobId) and new material. Use requestId to deduplicate one submission.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["prompt"],
      properties: {
        profile: field,
        role: field,
        target: field,
        replyTo: {
          ...field,
          description:
            "Continue the last successful async turn in this workspace.",
        },
        requestId: {
          ...field,
          pattern: "^[a-zA-Z0-9._-]{1,80}$",
          description:
            "Unique per round. An identical retry returns the original job during retention.",
        },
        prompt: { ...field, maxLength: 32000 },
        sessionId: field,
        keepSession: { type: "boolean" },
        model: field,
        effort: field,
        uploadNames: {
          type: "array",
          minItems: 1,
          maxItems: 5,
          uniqueItems: true,
          items: field,
        },
        receive: {
          type: "string",
          enum: ["txt", "md", "csv", "local-docx", "docx", "pdf"],
        },
        priority: {
          type: "integer",
          minimum: 0,
          maximum: 2,
          description: "0 background, 1 normal, 2 urgent",
        },
      },
    },
  },
  {
    name: "web_task_result",
    description:
      "Read status and completed reply by jobId. Cancel only while queued.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["jobId"],
      properties: {
        jobId: field,
        cancel: { type: "boolean" },
        waitMs: { type: "integer", minimum: 0, maximum: 10000 },
      },
    },
  },
];

// One level every minute. The score keeps increasing, even above urgent.
export function rank(job, now) {
  return job.priority + Math.floor((now - job.created) / 60000);
}

export function queue(web, busy = portBusy, interval = 1000) {
  const jobs = new Map();
  let timer,
    pumping = false;
  function finish(job, result, state) {
    const info = web.status(job.root).recent?.find((r) => r.id === job.jobId);
    job.sent = info?.sent;
    job.stage = info?.stage;
    job.state = state;
    job.result = result;
    job.resolve?.(result);
    for (const notify of job.waiters) notify();
    delete job.waiters;
    delete job.resolve;
    delete job.args;
    delete job.files;
    delete job.key;
    // A review can finish while the caller is editing. Keep its answer for the follow-up window.
    setTimeout(
      () => jobs.delete(job.jobId),
      job.sync ? 600000 : 3600000,
    ).unref();
    schedule();
  }
  function schedule(delay = 0) {
    if (
      (timer && delay > 0) ||
      pumping ||
      ![...jobs.values()].some((j) => j.state === "queued")
    )
      return;
    clearTimeout(timer);
    timer = setTimeout(pump, delay);
  }
  async function pump() {
    timer = undefined;
    pumping = true;
    try {
      const external = !web.status().active.length && (await busy());
      const now = Date.now();
      const waiting = [...jobs.values()]
        .filter((j) => j.state === "queued")
        .sort((a, b) => rank(b, now) - rank(a, now));
      for (const job of waiting) {
        if (Date.now() >= job.deadline) {
          finish(
            job,
            { ...reply("排队超时，未发送"), isError: true },
            "expired",
          );
          continue;
        }
        const active = web.status().active;
        if (external || active.filter((s) => s.state !== "waiting").length >= 4)
          continue;
        const a = job.args;
        const slot =
          a.sessionId && active.find((s) => s.session === a.sessionId);
        if (slot && slot.state !== "waiting") continue;
        const fail = (e) =>
          finish(job, { ...reply(e.message), isError: true }, "failed");
        try {
          if (current(a.target)?.key !== job.key) throw Error("站点配对已变化");
          if (job.replyTo && slot?.lastJobId !== job.replyTo)
            throw Error("原对话已变化，未发送");
          if (!a.sessionId && active.length >= 8) {
            const protectedIds = new Set(waiting.map((j) => j.args?.sessionId));
            if (!web.evict?.(protectedIds)) continue;
          }
          job.state = "running";
          const { root, jobId, files, priority } = job;
          Promise.resolve(
            web.ask(a, false, {
              root,
              jobId,
              files,
              priority,
              asyncTask: !job.sync,
            }),
          ).then((r) => {
            if (r.bindConflict === true) {
              job.state = "queued";
              schedule(interval);
            } else finish(job, r, r.isError ? "failed" : "done");
          }, fail);
        } catch (e) {
          fail(e);
        }
      }
    } finally {
      pumping = false;
      schedule(interval);
    }
  }
  const reserved = (id, root) =>
    [...jobs.values()].some((j) => j.root === root && j.args?.sessionId === id);
  function prepare(input, root, sync) {
    const { profile, role, replyTo, requestId, priority, ...raw } = input;
    if (
      [raw.target, profile, replyTo].filter((v) => v !== undefined).length !==
        1 ||
      (role !== undefined && profile === undefined)
    )
      throw Error(
        "指定一个网页 profile、target 或 replyTo，角色仅用于 profile 首轮",
      );
    if (
      raw.target === undefined &&
      [raw.model, raw.effort, raw.power, raw.sessionId].some(
        (v) => v !== undefined,
      )
    )
      throw Error("沿用原配置，不能混用模型或会话参数");
    if (replyTo !== undefined) {
      if (typeof replyTo !== "string" || !replyTo)
        throw Error("需要上一轮 jobId");
      const slot = web
        .status(root)
        .active.find((s) => s.lastJobId === replyTo && s.state === "waiting");
      if (!slot?.session)
        throw Error("上一轮已失效、忙碌或已有新回复，未新建对话");
      raw.target = slot.target;
      raw.sessionId = slot.session;
    } else if (profile !== undefined) {
      const { p, system } = resolveProfile(profile, role);
      if (p.protocol !== "web") throw Error("异步队列仅支持网页别名");
      raw.target = p.url;
      raw.model = p.model;
      raw.effort = p.effort;
      raw.prompt = system + "\n" + raw.prompt;
      if (raw.prompt.length > 32000)
        throw Error("含角色指令的内容过长，请使用附件");
    }
    if (typeof raw.target !== "string") throw Error("无效网页目标");
    const site = current(raw.target);
    if (!site) throw Error("尚未选择站点");
    if (site.url !== raw.target) throw Error("目标网址与已配对站点不一致");
    if (!capabilities(site).automatic) throw Error("仅支持已配对的自动网页");
    requireFeatures(site, raw);
    const args = sync ? raw : webDefaults(raw, raw.target, site);
    if (args.keepSession !== undefined && typeof args.keepSession !== "boolean")
      throw Error("无效的会话保留参数");
    if (args.sessionId) {
      if (
        args.model !== undefined ||
        args.effort !== undefined ||
        args.power !== undefined
      )
        throw Error("追问请沿用原模型");
      const slot = web
        .status(root)
        .active.find((s) => s.session === args.sessionId);
      if (!slot || slot.target !== args.target)
        throw Error("会话已失效或目标不匹配");
      if (reserved(args.sessionId, root)) throw Error("此会话已有待处理任务");
    } else resolveChoice(site, args);
    const files = prepareMany(args, args.target, root);
    if (files.wanted && (args.sessionId || args.keepSession))
      throw Error("原生附件下载请独立单轮");
    return { args, files, key: site.key };
  }

  function enqueue(input, root, sync = false) {
    const {
      priority = 1,
      profile,
      role,
      replyTo,
      requestId,
      prompt,
      sessionId,
    } = input;
    if (
      !Number.isInteger(priority) ||
      priority < 0 ||
      priority > 2 ||
      typeof prompt !== "string" ||
      !prompt.trim() ||
      prompt.length > 32000 ||
      (!sync &&
        Object.keys(input).some(
          (k) => !Object.hasOwn(queueTools[0].inputSchema.properties, k),
        )) ||
      (sync &&
        [profile, role, replyTo, requestId].some((v) => v !== undefined)) ||
      (sessionId !== undefined && (typeof sessionId !== "string" || !sessionId))
    )
      throw Error("无效的排队参数");
    let fingerprint;
    if (requestId !== undefined) {
      if (
        typeof requestId !== "string" ||
        !/^[a-zA-Z0-9._-]{1,80}$/.test(requestId)
      )
        throw Error("无效请求编号");
      fingerprint = createHash("sha256")
        .update(JSON.stringify(input, Object.keys(input).sort()))
        .digest("hex");
      const old = [...jobs.values()].find(
        (j) => j.root === root && j.requestId === requestId,
      );
      if (old) {
        if (old.fingerprint !== fingerprint)
          throw Error("请求编号已用于其他参数，请核对原任务");
        return { job: old, reused: true };
      }
    }
    const pending = [...jobs.values()].filter((j) => j.args);
    if (pending.length >= 32) throw Error("待处理任务已满");
    const jobId = randomUUID(),
      created = Date.now();
    const job = {
      jobId,
      root,
      requestId,
      fingerprint,
      replyTo,
      sync,
      waiters: new Set(),
      ...prepare(input, root, sync),
      priority,
      state: "queued",
      created,
      deadline: created + 900000,
    };
    jobs.set(jobId, job);
    schedule();
    return { job, reused: false };
  }
  function summary(job, active = web.status(job.root).active) {
    const slot = active.find((s) => s.jobId === job.jobId);
    const resumable =
      job.state === "done" &&
      active.some(
        (s) =>
          s.lastJobId === job.jobId &&
          s.state === "waiting" &&
          !reserved(s.session, job.root),
      );
    return {
      jobId: job.jobId,
      requestId: job.requestId,
      canReply: resumable,
      state: job.state,
      priority: job.priority,
      created: job.created,
      stage: slot?.state ?? job.stage,
      deadline:
        slot?.deadline ?? (job.state === "queued" ? job.deadline : undefined),
      attention: slot?.attention,
      sent: slot?.sent ?? job.sent,
    };
  }
  function read({ jobId, cancel, waitMs = 0 }, root) {
    if (
      !Number.isInteger(waitMs) ||
      waitMs < 0 ||
      waitMs > 10000 ||
      (cancel && waitMs)
    )
      throw Error("查询可等待 0 到 10000 毫秒，取消不等待");
    const job = jobs.get(jobId);
    if (!job || job.root !== root) throw Error("任务不存在或记录已过期");
    if (cancel === true) {
      if (job.state !== "queued") throw Error("只能取消排队中的任务");
      finish(
        job,
        { ...reply("排队已取消，未发送"), isError: true },
        "cancelled",
      );
    }
    const snapshot = () => reply({ ...summary(job), result: job.result });
    if (!waitMs || !job.waiters) return snapshot();
    return new Promise((resolve) => {
      const ready = () => {
        clearTimeout(timer);
        job.waiters?.delete(ready);
        resolve(snapshot());
      };
      const timer = setTimeout(ready, waitMs);
      job.waiters.add(ready);
    });
  }
  return {
    close(sessionId, root) {
      if (sessionId && reserved(sessionId, root))
        throw Error("会话已有排队或运行中的追问，请先查原任务");
      return web.close(sessionId, root);
    },
    submit(args, root) {
      const { job, reused } = enqueue(args, root);
      return reply({ ...summary(job), reused });
    },
    run: (args, root) =>
      new Promise((resolve) => {
        enqueue(args, root, true).job.resolve = resolve;
      }),
    list: (root) => {
      const active = web.status(root).active;
      return [...jobs.values()]
        .filter((j) => j.root === root)
        .map((j) => summary(j, active));
    },
    size: () => jobs.size,
    read,
  };
}
