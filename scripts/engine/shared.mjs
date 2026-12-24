import http from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";

import { windows, pipeName, pipeToken, state } from "./platform.mjs";

export function lockPath(path) {
  return windows ? join(state, "worker.lock") : path + ".lock";
}
// Local IPC. No workspace path comes from a tool argument.
export function socketPath() {
  if (windows) return pipeName(pipeToken());
  const tag = createHash("sha256").update(homedir()).digest("hex").slice(0, 12);
  const dir = join(tmpdir(), "ar-" + process.getuid() + "-" + tag);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o077)
    throw Error("调度目录权限异常");
  const path = join(dir, "v3.sock");
  if (Buffer.byteLength(path) >= 104) throw Error("调度目录路径过长");
  return path;
}

function request(path, op, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { socketPath: path, headers: windows ? { "x-router-token": pipeToken() } : {}, path: "/" + op, method: "POST", agent: false },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          text += chunk;
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            const answer = JSON.parse(text);
            if (answer.error)
              throw Object.assign(Error(answer.error), {
                sessionIntact: answer.sessionIntact === true,
              });
            resolve(answer.value);
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    let connected = false;
    req.on("socket", (socket) => {
      if (!socket.connecting) connected = true;
      else
        socket.once("connect", () => {
          connected = true;
        });
    });
    req.on("error", (error) => {
      if (!connected) error.beforeConnect = true;
      reject(error);
    });
    req.setTimeout(op === "ask" ? 3600000 : 15000, () =>
      req.destroy(Error("调度通信超时，请核对状态，不要重发")),
    );
    req.end(JSON.stringify(body));
  });
}

export function shared() {
  const root = resolve(
    process.env.AGENT_ROUTER_OUTPUTS || join(process.cwd(), "outputs"),
  );
  const call = async (op, args) => {
    const path = socketPath();
    // Send directly on the first connection. A post-connect reset may mean
    // the job was accepted, so never replay it on a second socket.
    const readOnly = op === "status" || (op === "read" && !args.cancel);
    let nextStart = 0;
    for (let i = 0; ; i++) {
      try {
        return await request(path, op, { root, args });
      } catch (e) {
        if (
          (!e.beforeConnect && !readOnly) ||
          !["ENOENT", "ECONNREFUSED", "ECONNRESET", "EPIPE"].includes(e.code) ||
          i >= 60
        )
          throw e;
        if (e.beforeConnect && i >= nextStart) {
          nextStart = i + 30;
          const child = spawn(
            process.execPath,
            [fileURLToPath(new URL("./worker.mjs", import.meta.url))],
            { detached: true, windowsHide: true, stdio: "ignore", cwd: tmpdir() },
          );
          child.on("error", () => {});
          child.unref();
        }
        await wait(80);
      }
    }
  };
  return {
    status: () => call("status"),
    ask: (args, inspect = false) => call("ask", { args, inspect }),
    close: (sessionId) => call("close", { sessionId }),
    submit: (args) => call("submit", args),
    read: (args) => call("read", args),
  };
}
