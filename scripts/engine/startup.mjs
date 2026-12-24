import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

function removeDeadOwner(lock) {
  const st = lstatSync(lock, { throwIfNoEntry: false });
  if (!st) return true;
  if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid()))
    throw Error("调度锁目录无效");
  const entries = readdirSync(lock);
  // Older workers used an empty directory and normally released it immediately.
  if (!entries.length) return Date.now() - st.mtimeMs > 2000;
  if (entries.length !== 1 || !/^owner-[1-9]\d{0,8}$/.test(entries[0]))
    return false;
  try {
    process.kill(Number(entries[0].slice(6)), 0);
    return false;
  } catch (e) {
    if (e.code !== "ESRCH") return false;
  }
  // Only unlink the observed dead owner's marker. A new owner's marker differs.
  unlinkSync(join(lock, entries[0]));
  return true;
}

export function acquireStartup(lock) {
  try {
    if (!removeDeadOwner(lock)) return null;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (process.platform === "win32") {
    try { rmdirSync(lock); } catch (e) {
      if (e.code !== "ENOENT") return null;
    }
  }
  // A rename may replace an empty directory but never another populated lock.
  const temp = mkdtempSync(lock + "-");
  const marker = "owner-" + process.pid;
  function release(dir) {
    unlinkSync(join(dir, marker));
    try {
      rmdirSync(dir);
    } catch (e) {
      if (!["ENOTEMPTY", "EEXIST", "ENOENT"].includes(e.code)) throw e;
    }
  }
  writeFileSync(join(temp, marker), "", { flag: "wx", mode: 0o600 });
  try {
    renameSync(temp, lock);
    return () => release(lock);
  } catch (e) {
    release(temp);
    if (["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].includes(e.code)) return null;
    throw e;
  }
}
