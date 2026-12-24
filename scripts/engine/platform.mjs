import { homedir } from "node:os";
import { join, isAbsolute, win32 } from "node:path";
import { existsSync, linkSync, unlinkSync, statSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { spawn } from "node:child_process";

export const windows = process.platform === "win32";
export const mac = process.platform === "darwin";
export const state = mac
  ? join(homedir(), "Library", "Application Support", "WebAgentBridge")
  : join(homedir(), ".config", "agent-router", "bridge");
export const python = windows ? "python.exe" : "python3";

export function browserCommand(url, os = process.platform, env = process.env) {
  if (new URL(url).protocol !== "https:") throw Error("需要 HTTPS 地址");
  if (env.AGENT_ROUTER_BROWSER === "chrome") {
    if (os === "darwin") return ["/usr/bin/open", ["-g", "-a", "Google Chrome", url]];
    if (os === "linux") {
      const paths = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/google-chrome"];
      return [paths.find(existsSync) ?? paths[0], [url]];
    }
    if (os === "win32") {
      const paths = [env.ProgramFiles, env.LOCALAPPDATA, env["ProgramFiles(x86)"]]
        .filter(Boolean)
        .map(dir => win32.join(dir, "Google", "Chrome", "Application", "chrome.exe"));
      const file = paths.find(existsSync) ?? paths[0];
      if (!file) throw Error("找不到 Chrome 安装目录");
      return [file, [url]];
    }
  }
  if (os === "darwin") return ["/usr/bin/open", ["-g", "-a", "Safari", url]];
  if (os !== "linux" && os !== "win32") throw Error("不支持的桌面系统");
  const win = os === "win32";
  const executable = env.AGENT_ROUTER_BROWSER || (win
    ? win32.join(env["ProgramFiles(x86)"] || env.ProgramFiles || "C:\\Program Files (x86)",
        "Microsoft", "Edge", "Application", "msedge.exe")
    : "/usr/bin/firefox");
  if (win ? !/^[a-z]:\\.*\.exe$/i.test(executable) : !isAbsolute(executable))
    throw Error("AGENT_ROUTER_BROWSER 需要浏览器可执行文件的绝对路径");
  return [executable, [url]];
}

// A browser may stay alive for hours. Never kill it on a launch timeout.
export function openPage(url, fail) {
  try {
    const [file, args] = browserCommand(url);
    if (!statSync(file).isFile()) return fail();
    const child = spawn(file, args, { stdio: "ignore", detached: true });
    child.once("error", fail);
    child.once("exit", code => { if (code) fail(); });
    child.unref();
  } catch {
    fail();
  }
}

// The pipe name is visible locally. Authenticate requests separately.
export function pipeToken() {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const file = join(state, "ipc-token");
  if (!existsSync(file)) {
    // Publish the complete token atomically when several clients start together.
    const temp = file + "." + randomBytes(12).toString("hex");
    writeFileSync(temp, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
    try {
      linkSync(temp, file);
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    } finally {
      unlinkSync(temp);
    }
  }
  const token = readFileSync(file, "utf8");
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error("调度凭据异常");
  return token;
}
export function pipeName(token) {
  return "\\\\.\\pipe\\agent-router-" + createHash("sha256").update(token).digest("hex");
}
