import http from "node:http";
import { connect } from "node:net";
import { isAbsolute } from "node:path";
import { unlinkSync } from "node:fs";
import { acquireStartup } from "./startup.mjs";
import { windows, pipeToken } from "./platform.mjs";
import { socketPath, lockPath } from "./shared.mjs";
import { broker } from "./tasks.mjs";
import { queue } from "./queue.mjs";
import { current } from "./site.mjs";
import { capabilities } from "./adapters/catalog.mjs";

const path = socketPath();
const token = windows ? pipeToken() : null;
const web = broker();
const jobs = queue(web);
let used = Date.now();
const server = http.createServer(async (req, res) => {
  used = Date.now();
  const send = (data) => res.end(JSON.stringify(data));
  try {
    if (windows && req.headers["x-router-token"] !== token) throw Error("调度凭据无效");
    if (req.method !== "POST") throw Error("无效请求");
    let text = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 7500000) throw Error("请求过大");
    }
    if (req.url === "/ping") return send({ value: true });
    const { root, args } = JSON.parse(text);
    if (!isAbsolute(root)) throw Error("缺少工作区");
    let value;
    switch (req.url) {
      case "/status":
        value = { ...web.status(root), jobs: jobs.list(root) };
        break;
      case "/close":
        value = jobs.close(args.sessionId, root);
        break;
      case "/submit":
        value = jobs.submit(args, root);
        break;
      case "/read":
        value = await jobs.read(args, root);
        break;
      case "/ask": {
        const a = args.args;
        const site = current(a.target);
        if (args.inspect || !site || !capabilities(site).automatic)
          value = await web.ask(a, args.inspect, { root });
        else {
          // Only enqueue validation rejects. Dispatched turns resolve with a result.
          try {
            value = await jobs.run(a, root);
          } catch (error) {
            const intact = Boolean(
              a.sessionId &&
                web
                  .status(root)
                  .active.some(
                    (s) =>
                      s.session === a.sessionId &&
                      s.target === a.target &&
                      s.state === "waiting",
                  ),
            );
            return send({ error: error.message, sessionIntact: intact });
          }
        }
        break;
      }
      default:
        throw Error("未知调度请求");
    }
    send({ value });
  } catch (e) {
    send({ error: e.message });
  }
});

// Serialize simultaneous cold starts. Reclaim only a refused socket under the lock.
server.on("connection", () => {
  used = Date.now();
});
const release = acquireStartup(lockPath(path));
if (!release) process.exit(0);
try {
  const exists = await new Promise((resolve, reject) => {
    const s = connect(path);
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("error", (e) => {
      if (!windows && e.code === "ECONNREFUSED") unlinkSync(path);
      if (["ENOENT", "ECONNREFUSED"].includes(e.code)) resolve(false);
      else reject(e);
    });
  });
  if (!exists) {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, resolve);
    });
    used = Date.now();
    setInterval(() => {
      if (
        Date.now() - used > 60000 &&
        !web.status().active.length &&
        !jobs.size()
      )
        server.close();
    }, 15000).unref();
  }
} finally {
  release();
}
