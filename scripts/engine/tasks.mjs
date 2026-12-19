import http from "node:http";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { current } from "./site.mjs";
import { capabilities, resolveChoice } from "./adapters/catalog.mjs";
import { collect, saveText, prepareMany } from "./files.mjs";

const launch = (url, fail) =>
  execFile(
    "/usr/bin/open",
    ["-g", "-a", "Safari", url],
    { timeout: 10000 },
    (e) => {
      if (e) fail();
    },
  );
const output = (text, isError = false) => ({
  content: [{ type: "text", text }],
  isError,
});
export const phases = {
  queued: 300000,
  claimed: 120000,
  uploading: 900000,
  sending: 60000,
  sent: 600000,
  recovering: 300000,
  downloading: 300000,
  idle: 3600000,
};
export function broker({ open = launch, port = 43182, limits = phases } = {}) {
  const slots = new Map(),
    sessions = new Map(),
    recent = [];
  function status(root) {
    const now = Date.now();
    const active = [...slots.values()];
    const score = (j) => j.priority + Math.floor((now - j.changed) / 60000);
    const focus = active
      .filter(
        (s) =>
          s.job &&
          s.job.hidden &&
          now - s.job.changed > 45000 &&
          [
            "claimed",
            "uploading",
            "sent",
            "recovering",
            "downloading",
          ].includes(s.job.state),
      )
      .sort(
        (a, b) => score(b.job) - score(a.job) || a.job.changed - b.job.changed,
      )[0];
    return {
      active: active
        .filter((s) => root === undefined || s.root === root)
        .map((s) => ({
          target: s.site.url,
          state: s.job?.state ?? "waiting",
          session: s.session,
          lastJobId: s.lastJobId,
          jobId: s.job?.id,
          deadline: s.job?.deadline ?? s.expires,
          attention: focus === s ? "foreground" : undefined,
          sent: s.job?.sent,
        })),
      recent: recent
        .filter((r) => root === undefined || r.root === root)
        .slice(-12)
        .map(({ root, ...record }) => record),
    };
  }
  function evict(protectedIds) {
    const victim = [...sessions.values()]
      .filter((s) => !s.job && !protectedIds.has(s.session))
      .sort((a, b) => a.expires - b.expires)[0];
    if (!victim) return false;
    remove(victim);
    return true;
  }
  function phase(s, j, state, budget = limits[state]) {
    clearTimeout(j.timer);
    j.state = state;
    j.changed = Date.now();
    // A suspended event loop can wake after both budgets have elapsed.
    j.deadline = (state === "recovering" ? j.deadline : j.changed) + budget;
    j.timer = setTimeout(
      () => {
        if (s.job !== j || j.state !== state) return;
        if (state === "sent") return phase(s, j, "recovering");
        finish(
          s,
          j,
          "等待超时，最后阶段 " +
            state +
            (j.sent || state === "sending"
              ? "。可能已发送，核对原网页，勿重发。"
              : "。脚本未确认发送，请检查页面和附件。"),
          true,
        );
      },
      Math.max(1, j.deadline - Date.now()),
    );
  }
  function remove(s) {
    clearTimeout(s.idle);
    if (s.session) sessions.delete(s.session);
    slots.delete(s.ticket);
    if (!slots.size && server.listening) server.close();
  }
  function finish(s, j, text, error = false) {
    if (!j || s.job !== j) return;
    clearTimeout(j.timer);
    if (j.onListen) server.off("listening", j.onListen);
    j.controller.abort();
    recent.push({
      root: s.root,
      sent: j.sent,
      id: j.id,
      target: s.site.url,
      stage: j.state,
      success: !error,
      file: j.wanted ?? j.inline,
      time: new Date().toISOString(),
    });
    if (recent.length > 128) recent.shift();
    s.job = null;
    if (!error && j.keep) {
      s.lastJobId = j.asyncTask ? j.id : undefined;
      sessions.set(s.session, s);
      const idle = j.modern ? limits.idle : Math.min(limits.idle, 600000);
      s.expires = Date.now() + idle;
      s.idle = setTimeout(() => remove(s), idle);
      s.idle.unref();
      text += "\n会话 ID " + s.session;
    } else remove(s);
    j.resolve(output(text, error));
  }
  function close(id, root) {
    const s = sessions.get(id);
    if (!s || s.root !== root || s.job) throw Error("会话不存在或忙碌");
    remove(s);
    return output("已结束本机追问，网页对话仍保留");
  }
  const server = http.createServer(async (req, res) => {
    const end = (code, data = {}) => {
      res.writeHead(code, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(data));
    };
    const s = slots.get(req.headers["x-web-task"] || "");
    if (
      req.headers.host !== "127.0.0.1:" + port ||
      !s ||
      s.site.key !== req.headers["x-bridge-key"] ||
      current(s.site.url)?.key !== s.site.key
    )
      return end(403);
    const j = s.job;
    // The last response may already be committed even if its HTTP acknowledgement was lost.
    if (
      req.method === "POST" &&
      req.url === "/reply" &&
      s.accepted &&
      req.headers["x-job-id"] === s.accepted
    )
      return end(200);
    if (j && j.state !== "receiving" && Date.now() >= j.deadline) {
      if (j.state === "sent") phase(s, j, "recovering");
      if (Date.now() >= j.deadline) return end(409);
    }
    if (req.method === "GET" && req.url === "/poll") {
      if (!j || j.state !== "queued") return end(200);
      if (
        (j.keep ||
          j.follow ||
          j.files?.length > 1 ||
          (s.site.profile === "chat" && j.files?.length)) &&
        !["0.6.0", "0.6.1", "0.8.0"].includes(req.headers["x-bridge-version"])
      ) {
        end(409);
        return finish(s, j, "需要更新浏览器脚本至 0.6.0", true);
      }
      j.hidden = req.headers["x-hidden"] === "1";
      j.modern = req.headers["x-bridge-version"] === "0.8.0";
      if (j.modern) phase(s, j, "claimed");
      else phase(s, j, "claimed", j.wanted ? 420000 : 300000);
      const {
        id,
        prompt,
        files,
        wanted,
        choice,
        power,
        inspect,
        keep,
        follow,
      } = j;
      return end(200, {
        deadline: j.deadline,
        idleMs: limits.idle,
        id,
        prompt,
        wanted,
        choice,
        power,
        inspect,
        keep,
        follow,
        ...(files?.length === 1 ? { file: files[0] } : { files }),
      });
    }
    if (!j || j.state === "queued" || j.state === "receiving") return end(409);
    if (req.method === "GET") {
      if (j.modern && req.headers["x-job-id"] !== j.id) return end(409);
      j.hidden = req.headers["x-hidden"] === "1";
      const info = () =>
        end(200, { id: j.id, deadline: j.deadline, stage: j.state });
      if (req.url === "/progress" && j.modern) {
        const progress = req.headers["x-progress"];
        if (progress && progress !== j.progress) {
          j.progress = progress;
          j.changed = Date.now();
        }
        return info();
      }
      if (
        req.url === "/uploading" &&
        j.modern &&
        j.state === "claimed" &&
        j.files?.length
      ) {
        phase(s, j, "uploading");
        return info();
      }
      if (req.url === "/check") {
        if (!j.modern) return info();
        if (!["claimed", "uploading"].includes(j.state)) return end(409);
        phase(s, j, "sending");
        return info();
      }
      if (req.url === "/sent" && j.modern && j.state !== "sending")
        return end(409);
      if (
        req.url === "/sent" &&
        (j.state === "sending" || (!j.modern && j.state === "claimed"))
      ) {
        j.sent = true;
        phase(s, j, "sent");
        return info();
      }
      if (
        req.url === "/downloading" &&
        j.wanted &&
        ["sent", "recovering"].includes(j.state)
      ) {
        phase(s, j, "downloading");
        return info();
      }
      return end(409);
    }
    if (j.modern && req.headers["x-job-id"] !== j.id) return end(409);
    if (req.method !== "POST" || req.url !== "/reply") return end(404);
    const rejectReply = (message, code = 400) => {
      if (!res.headersSent) end(code);
      if (s.job === j && j.state !== "receiving")
        finish(s, j, message + "，请核对原网页，勿重复发送", true);
    };
    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 250000)
          return rejectReply("网页回复超过 250000 字符", 413);
      }
      const body = JSON.parse(raw);
      if (!body || typeof body.id !== "string")
        return rejectReply("缺少回复任务标识");
      if (s.job !== j || body.id !== j.id || j.state === "receiving")
        return end(409);
      const text = body.error || body.text;
      if (typeof text !== "string" || !text.trim())
        return rejectReply("网页回复为空");
      if (
        j.modern &&
        !body.error &&
        !j.inspect &&
        !j.sent &&
        j.state !== "sending"
      )
        return end(409);
      s.accepted = j.id;
      end(200);
      if (body.error) return finish(s, j, text, true);
      j.state = "receiving";
      clearTimeout(j.timer);
      try {
        if (j.inline)
          return finish(
            s,
            j,
            "正文已保存 " + saveText(j.inline, text, j.localWord, s.root),
          );
        if (j.wanted)
          return finish(s, j, text + "\n已保存 " + (await collect(j, s.root)));
        finish(s, j, text);
      } catch (e) {
        finish(
          s,
          j,
          e.message +
            (j.wanted
              ? "。请核对 Safari 下载后调用 receive_web_file，无需重发。"
              : "") +
            "\n" +
            text,
          true,
        );
      }
    } catch {
      rejectReply("无法解析网页回复");
    }
  });
  let binding = false;
  server.on("listening", () => {
    binding = false;
  });
  server.on("error", (e) => {
    const conflict = binding && e.code === "EADDRINUSE";
    binding = false;
    for (const s of slots.values()) {
      const j = s.job;
      // No tab has been opened and no task was claimed. A page error
      // with the same text must never trigger a replay.
      if (
        conflict &&
        j?.onListen &&
        j.fromQueue &&
        !j.follow &&
        j.state === "queued"
      ) {
        server.off("listening", j.onListen);
        clearTimeout(j.timer);
        j.controller.abort();
        s.job = null;
        remove(s);
        j.resolve({ bindConflict: true });
      } else if (j) finish(s, j, e.code, true);
      else remove(s);
    }
  });
  function ask(args, inspect = false, context = {}) {
    const { target, sessionId, keepSession = false } = args;
    if (
      typeof target !== "string" ||
      !target ||
      typeof keepSession !== "boolean"
    )
      throw Error("请指定完整目标网址并检查会话参数");
    const site = current(target);
    if (!site) throw Error("尚未选择站点");
    if (site.url !== target) throw Error("目标网址与已配对站点不一致");
    const cap = capabilities(site);
    const prev = sessions.get(sessionId);
    if (
      sessionId !== undefined &&
      (!prev ||
        prev.root !== context.root ||
        prev.site.url !== target ||
        prev.site.key !== site.key)
    )
      throw Error("会话已失效或目标不匹配，未新建对话");
    if (
      prev &&
      (prev.job || args.model || args.effort || args.power || inspect)
    )
      throw Error("追问需等待空闲并沿用原模型");
    if (keepSession && !cap.automatic) throw Error("请更新为自动派发脚本");
    if (
      [...slots.values()].filter((s) => s.job).length >= 4 ||
      (!prev && (slots.size >= 8 || (!cap.automatic && slots.has(""))))
    )
      throw Error("并发任务已满");
    const choice = inspect || prev ? {} : resolveChoice(site, args);
    const files = inspect
      ? {}
      : (context.files ?? prepareMany(args, site.url, context.root));
    if (files.wanted && (prev || keepSession))
      throw Error("原生附件下载请在独立任务使用");
    let prompt = inspect ? "" : args.prompt;
    if (files.inline) {
      const token = files.inline.split(".")[0];
      prompt +=
        " 请以 " +
        files.inline.split(".")[1] +
        " 原文回复，不要生成附件。用一个纯文本代码块包裹全部内容，代码块内首行仅写 BEGIN-" +
        token +
        " ，末行仅写 END-" +
        token +
        " ，两行之间写完整文件内容。";
    }
    if (files.wanted)
      prompt +=
        " 请生成可下载的附件，文件名严格使用 " +
        files.wanted +
        " ，另在聊天中简短回复结果。";
    const s = prev ?? {
      site,
      root: context.root,
      ticket: cap.automatic ? randomUUID() : "",
      session: keepSession ? randomUUID() : undefined,
    };
    clearTimeout(s.idle);
    slots.set(s.ticket, s);
    return new Promise((resolve) => {
      const controller = new AbortController();
      const j = (s.job = {
        controller,
        signal: controller.signal,
        priority: context.priority ?? 1,
        sent: false,
        ...choice,
        ...files,
        id: context.jobId ?? randomUUID(),
        asyncTask: context.asyncTask,
        fromQueue: Boolean(context.jobId),
        resolve,
        inspect,
        prompt,
        keep: keepSession,
        follow: Boolean(prev),
        state: "queued",
      });
      phase(s, j, "queued");
      const start = () => {
        j.onListen = null;
        if (!prev && s.ticket && s.job === j)
          open(target + "#web-agent=" + s.ticket, () => {
            if (j.state === "queued") finish(s, j, "Safari 打开失败", true);
          });
      };
      if (server.listening && server.address()) start();
      else {
        j.onListen = start;
        server.once("listening", start);
        if (!binding) {
          binding = true;
          server.listen(port, "127.0.0.1");
        }
      }
    });
  }
  return { ask, close, status, evict };
}
