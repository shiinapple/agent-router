import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { copyFileSync, constants, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";

const root = fileURLToPath(new URL("../", import.meta.url));
const parent = join(homedir(), ".agents", "skills");
const dest = join(parent, "agent-router");
if (lstatSync(dest, { throwIfNoEntry: false }))
  throw Error("安装目录已存在，请先比较版本，不会覆盖 " + dest);

// Include only reviewed files even when installing from an unpacked source ZIP.
const files = [
  "AI_SETUP.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "SKILL.md",
  "agents/openai.yaml",
  "references/configuration.md",
  "references/verification.md",
  "scripts/check.mjs",
  "scripts/selftest.mjs",
  "scripts/engine/verification.mjs",
  "scripts/engine/verification.test.mjs",
  "scripts/engine/recovery.test.mjs",
  "scripts/engine/LICENSE",
  "scripts/engine/adapters/catalog.mjs",
  "scripts/engine/adapters/chat.js",
  "scripts/engine/adapters/claude.js",
  "scripts/engine/adapters/gemini.js",
  "scripts/engine/adapters/generic.js",
  "scripts/engine/agent.mjs",
  "scripts/engine/bridge.mjs",
  "scripts/engine/browser.test.mjs",
  "scripts/engine/files.mjs",
  "scripts/engine/generic.json",
  "scripts/engine/platform.mjs",
  "scripts/engine/platform.test.mjs",
  "scripts/engine/profiles.json",
  "scripts/engine/providers.mjs",
  "scripts/engine/queue.mjs",
  "scripts/engine/queue.test.mjs",
  "scripts/engine/receive.mjs",
  "scripts/engine/router.mjs",
  "scripts/engine/script.template.js",
  "scripts/engine/session.test.mjs",
  "scripts/engine/shared.mjs",
  "scripts/engine/shared.test.mjs",
  "scripts/engine/site.mjs",
  "scripts/engine/site.test.mjs",
  "scripts/engine/startup.mjs",
  "scripts/engine/startup.test.mjs",
  "scripts/engine/tasks.mjs",
  "scripts/engine/word.py",
  "scripts/engine/worker.mjs",
  "scripts/install.mjs",
  "scripts/package.sh",
  "scripts/setup.command",
];
mkdirSync(parent, { recursive: true });
const stage = mkdtempSync(join(parent, ".agent-router-"));
try {
  for (const name of files) {
    let path = root;
    for (const part of name.split("/")) {
      path = join(path, part);
      if (lstatSync(path).isSymbolicLink()) throw Error("不安装符号链接 " + name);
    }
    const out = join(stage, name);
    mkdirSync(dirname(out), { recursive: true });
    copyFileSync(path, out, constants.COPYFILE_EXCL);
  }
  renameSync(stage, dest);
} catch (error) {
  rmSync(stage, { recursive: true, force: true });
  throw error;
}
console.log("已安装", dest);
