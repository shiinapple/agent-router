// Run with Node 26. Each test file runs in its own process.
import { run } from "node:test";
import { spawnSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { join, basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--report" || !args[1].endsWith(".md")))
  throw Error("用法：node scripts/selftest.mjs [--report 新文件.md]");
const dir = fileURLToPath(new URL("./engine/", import.meta.url));
const groups = {
  "recovery.test.mjs": "断线恢复与工作区隔离",
  "queue.test.mjs": "异步队列与去重",
  "shared.test.mjs": "跨工作区协作",
  "startup.test.mjs": "进程通信与重启",
  "session.test.mjs": "会话与超时",
  "browser.test.mjs": "模拟网页",
  "site.test.mjs": "站点配对",
  "platform.test.mjs": "系统与文件",
};
const rows = [];
function record(group, name, status, detail = "") {
  rows.push({ group, name, status, detail });
  console.log("[" + status + "] " + group + " · " + name + (detail ? " — " + detail : ""));
}
const files = readdirSync(dir).filter(f => f.endsWith(".test.mjs"));
for (const file of Object.keys(groups)) {
  if (!files.includes(file)) record(groups[file], file, "失败", "缺少测试文件");
}
const started = new Date().toISOString();
const probe = spawnSync(process.execPath, [fileURLToPath(new URL("./check.mjs", import.meta.url))],
  { timeout: 15000, encoding: "utf8" });
record("本机 MCP", "stdio 握手、工具发现、读取配置", probe.status === 0 ? "通过" : "失败",
  probe.status === 0 ? "" : "单独运行 node scripts/check.mjs 排查");
const seen = new Set();
if (files.length) {
  const stream = run({ files: files.map(f => join(dir, f)), timeout: 45000, concurrency: 3 });
  for await (const { type, data } of stream) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    const file = basename(data.file ?? data.name);
    const group = groups[file] ?? file;
    seen.add(file);
    // This parent only coordinates the individual disconnect scenarios.
    if (data.name === "恢复与隔离集成流程" &&
        (type === "test:pass" || data.details?.error?.failureType === "subtestsFailed")) continue;
    const status = data.skip || data.todo ? "跳过" : type === "test:pass" ? "通过" : "失败";
    const detail = status === "失败" ? file + ":" + (data.line ?? "?") + " " +
      (data.details?.error?.failureType ?? "请单独复测") :
      status === "跳过" ? (typeof data.skip === "string" ? data.skip : "未执行，请检查依赖") : "";
    record(group, data.name === data.file ? file : data.name, status, detail);
  }
}
for (const file of files) {
  if (!seen.has(file)) record(groups[file] ?? file, file, "失败", "没有测试结果");
}
const count = label => rows.filter(r => r.status === label).length;
const totals = ["通过","失败","跳过"].map(s => s + " " + count(s)).join(" · ");
const verdict = count("失败") ? "存在失败" : count("跳过") ? "未全部验证" : "本机自动检查通过";
const limits = [
  "不支持：后台调度进程退出或电脑重启后找回内存任务。旧编号查询会失效，不能据此认定消息未发送。",
  "未验证：真实网站登录、扩展权限、发送和回复、真实断网或刷新标签页后的恢复。",
  "未验证：实际会员额度及节省金额、真实模型切换、第三方网页附件上传下载和客户端实际加载。",
];
const report = [
  "# Agent Router 功能自检", "",
  "**" + verdict + "**　" + totals, "",
  started + " · " + process.platform + " " + process.arch + " · Node " + process.version, "",
  "使用真实本地 MCP 进程、隔离工作区和模拟网页。通过表示该项断言成立，不代表线上服务可用。", "",
  "## 断线后能恢复什么", "",
  ...limits.map(s => "- " + s), "",
  "## 逐项结果", "",
];
for (const group of new Set(["断线恢复与工作区隔离", ...rows.map(r => r.group)])) {
  report.push("### " + group, "");
  for (const r of rows.filter(r => r.group === group))
    report.push("- **" + r.status + "**　" + r.name + (r.detail ? "（" + r.detail + "）" : ""));
  report.push("");
}
console.log("\n" + verdict + " · " + totals);
for (const line of limits) console.log(line);
if (args[1]) {
  writeFileSync(resolve(args[1]), report.join("\n"), { flag: "wx", mode: 0o600 });
  console.log("报告已保存到 " + resolve(args[1]));
}
process.exitCode = count("失败") ? 1 : count("跳过") ? 2 : 0;
