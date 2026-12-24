import { python, windows } from "./platform.mjs";
import { homedir } from "node:os";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  lstatSync,
  openSync,
  fstatSync,
  closeSync,
  constants,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { execFileSync } from "node:child_process";
const downloads = process.env.AGENT_ROUTER_DOWNLOADS || join(homedir(), "Downloads");
const defaultRoot =
  process.env.AGENT_ROUTER_OUTPUTS || join(process.cwd(), "outputs");
const types = {
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
};
export function prepare(
  { attachment, uploadName, receive, target },
  approvedTarget,
  outputs = defaultRoot,
) {
  if (
    attachment === undefined &&
    receive === undefined &&
    uploadName === undefined
  )
    return {};
  if (!approvedTarget || target !== approvedTarget) throw Error("未批准的站点");
  const result = {};
  // Only direct children of outputs. Never accept a path from a webpage.
  if (uploadName !== undefined) {
    if (
      attachment !== undefined ||
      typeof uploadName !== "string" ||
      (windows && /[:<>"|?*]/.test(uploadName)) ||
      uploadName.startsWith(".") ||
      basename(uploadName) !== uploadName ||
      !Object.hasOwn(types, uploadName.split(".").pop())
    )
      throw Error("请选择 outputs 下的单个文件");
    const path = join(outputs, uploadName);
    if (!lstatSync(outputs).isDirectory())
      throw Error("outputs 不能是符号链接");
    const before = lstatSync(path);
    if (!before.isFile()) throw Error("只允许普通文件");
    const fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const st = fstatSync(fd);
      if (!st.isFile() || before.ino !== st.ino || before.dev !== st.dev || st.size > 5242880)
        throw Error("只允许不超过 5 MiB 的普通文件");
      attachment = {
        name: uploadName,
        base64: readFileSync(fd).toString("base64"),
      };
    } finally {
      closeSync(fd);
    }
  }
  if (attachment !== undefined) {
    const { name, base64 } = attachment;
    const type = typeof name === "string" && types[name.split(".").pop()];
    if (
      typeof name !== "string" ||
      !/^[-\p{L}\p{N} _().]{1,100}$/u.test(name) ||
      !Object.values(types).includes(type) ||
      typeof base64 !== "string" ||
      !base64 ||
      Buffer.byteLength(base64, "base64") > 5242880 ||
      Buffer.from(base64, "base64").toString("base64") !== base64
    )
      throw Error("附件名称、格式或大小无效");
    result.file = { name, type, base64 };
  }
  if (receive !== undefined) {
    if (!["docx", "pdf", "txt", "csv", "md"].includes(receive))
      throw Error("不支持的收件类型");
    result.wanted = "audit-" + randomBytes(5).toString("hex") + "." + receive;
    if (["md", "txt", "csv"].includes(receive)) {
      result.inline = result.wanted;
      delete result.wanted;
    } else result.before = new Set(readdirSync(downloads));
  }
  return result;
}
export async function collect(task, outputs = defaultRoot) {
  const ext = task.wanted.split(".").pop();
  if (!/^audit-[a-f0-9]{10}\.(docx|pdf)$/.test(task.wanted))
    throw Error("无效收件名");
  const path = join(downloads, task.wanted);
  const fingerprint = (st) => [st.dev, st.ino, st.size, st.mtimeMs].join(":");
  let last = "",
    invalid = false;
  for (let i = 0; i < 60; i++) {
    if (i) await wait(500);
    if (task.signal?.aborted) throw Error("收件已取消");
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st || task.before.has(task.wanted)) {
      last = "";
      continue;
    }
    if (!st.isFile() || st.size > 25000000) throw Error("下载类型或大小异常");
    if (!st.size || last !== fingerprint(st)) {
      last = fingerprint(st);
      continue;
    }
    const data = readFileSync(path);
    if (ext === "pdf") {
      invalid =
        !data.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
        !data.subarray(-1024).toString("latin1").trimEnd().endsWith("%%EOF");
    } else {
      try {
        execFileSync(python, ["-I", "-X", "utf8", "-c",
          "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); i=z.getinfo('word/document.xml'); sys.exit(0 if i.file_size<=50000000 and z.read(i) else 1)", path], {
          timeout: 3000,
          stdio: "ignore",
        });
        invalid = false;
      } catch {
        invalid = true;
      }
    }
    const after = lstatSync(path, { throwIfNoEntry: false });
    if (
      invalid ||
      !after ||
      last !== fingerprint(after) ||
      data.length !== st.size
    )
      continue;
    mkdirSync(outputs, { recursive: true });
    if (!lstatSync(outputs).isDirectory())
      throw Error("outputs 不能是符号链接");
    const dest = join(outputs, task.wanted);
    writeFileSync(dest, data, { flag: "wx", mode: 0o600 });
    return dest;
  }
  if (invalid) throw Error("下载文件不完整或格式不符 " + task.wanted);
  throw Error("未收到本次任务文件 " + task.wanted + "，请检查 浏览器下载状态");
}

export function saveText(name, text, localWord = false, outputs = defaultRoot) {
  if (!/^audit-[a-f0-9]{10}\.(md|csv|txt)$/.test(name))
    throw Error("无效文本文件名");
  const token = name.split(".")[0];
  const start = "BEGIN-" + token,
    end = "END-" + token;
  const lines = text.replaceAll("\r", "").split("\n");
  const a = lines.findIndex((l) => l.trim() === start),
    b = lines.findIndex((l) => l.trim() === end);
  if (
    a < 0 ||
    b <= a + 1 ||
    text.split(start).length !== 2 ||
    text.split(end).length !== 2
  )
    throw Error("缺少完整的文件边界，未保存");
  const data = lines.slice(a + 1, b).join("\n");
  if (!data.trim()) throw Error("正文为空");
  mkdirSync(outputs, { recursive: true });
  if (!lstatSync(outputs).isDirectory()) throw Error("outputs 不能是符号链接");
  const dest = join(outputs, name);
  writeFileSync(dest, data + "\n", { flag: "wx", mode: 0o600 });
  if (localWord) {
    const doc = dest.replace(/\.md$/, ".docx");
    const bytes = execFileSync(
      python,
      ["-I", "-X", "utf8", fileURLToPath(new URL("./word.py", import.meta.url))],
      { input: data, timeout: 15000, maxBuffer: 3000000 },
    );
    writeFileSync(doc, bytes, { flag: "wx", mode: 0o600 });
    return dest + "\n本机生成 Word " + doc;
  }
  return dest;
}

export function prepareMany(args, approvedTarget, outputs = defaultRoot) {
  const { uploadNames, target } = args;
  if (
    uploadNames !== undefined &&
    (!Array.isArray(uploadNames) ||
      !uploadNames.length ||
      uploadNames.length > 5 ||
      new Set(uploadNames).size !== uploadNames.length ||
      args.attachment !== undefined ||
      args.uploadName !== undefined)
  )
    throw Error("请提供 1 到 5 个不重复的文件名");
  const localWord = args.receive === "local-docx";
  const { file, ...result } = prepare(
    { ...args, receive: localWord ? "md" : args.receive },
    approvedTarget,
    outputs,
  );
  const files = uploadNames
    ? uploadNames.map(
        (uploadName) =>
          prepare({ target, uploadName }, approvedTarget, outputs).file,
      )
    : file
      ? [file]
      : [];
  if (
    files.reduce((n, f) => n + Buffer.byteLength(f.base64, "base64"), 0) >
    5242880
  )
    throw Error("附件合计超过 5 MiB");
  return { ...result, files, localWord };
}
