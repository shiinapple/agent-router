import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { randomUUID } from "node:crypto";
import { config, render } from "./site.mjs";

async function simulate(delay, change = false, features, withFile = true) {
  const site = {
    ...config("https://test.invalid/new", "generic"),
    auto: true,
    key: "fake",
    features,
  };
  const location = new URL(site.url + "#web-agent=" + randomUUID());
  const id = randomUUID(),
    s = site.selectors;
  let now = 100,
    uploads = 0,
    clicks = 0,
    tries = 0,
    clickedAt = 0,
    delivered;
  let done;
  const complete = new Promise((resolve) => {
    done = resolve;
  });
  class Area {
    value = "";
    isConnected = true;
    focus() {}
    closest() {}
    dispatchEvent() {}
    getClientRects() {
      return [1];
    }
    getAttribute() {
      return null;
    }
  }
  const editor = new Area();
  const submit = Object.assign(new Area(), {
    click() {
      clicks++;
      clickedAt = now;
    },
  });
  const input = {
    dispatchEvent() {
      uploads++;
    },
  };
  const chip = Object.assign(new Area(), {
    matches: () => true,
    innerText: "sample.txt",
  });
  const indicator = Object.assign(new Area(), {
    closest: (q) => q.includes("form"),
  });
  const answer = {
    innerText: "new answer",
    matches: () => false,
    querySelector: () => null,
  };
  const document = {
    hidden: true,
    body: { append() {} },
    createElement: () => ({ style: {} }),
    querySelectorAll(q) {
      if (q === s.editor) return [editor];
      if (q === s.send) return [submit];
      if (q === "input[type=file]") return [input];
      if (q.includes("[data-file-name]")) return uploads ? [chip] : [];
      if (q.includes("progressbar")) return now < delay ? [indicator] : [];
      if (features?.includes("reply") !== false && q === s.response && clicks && now > clickedAt + 605000)
        return [answer];
      return [];
    },
    querySelector: (q) =>
      features?.includes("reply") !== false && q === s.response && clicks && now > clickedAt + 605000 ? answer : null,
  };
  const context = {
    window: {},
    document,
    location,
    URL,
    Event,
    InputEvent: Event,
    HTMLTextAreaElement: Area,
    Date: { now: () => now },
    atob,
    File,
    DataTransfer: class {
      items = { add() {} };
      files = [];
    },
    setTimeout(fn, ms) {
      now += ms;
      queueMicrotask(fn);
    },
    clearTimeout() {},
    setInterval() {},
    clearInterval() {},
    GM_xmlhttpRequest(req) {
      const route = req.url.split("/").at(-1);
      let data = { id, deadline: now + 120000 };
      if (route === "poll")
        Object.assign(data, {
          prompt: "verify",
          file: withFile ? { base64: "YQ==", name: "sample.txt", type: "text/plain" } : undefined,
        });
      if (route === "uploading") data.deadline = now + 900000;
      if (route === "check" && change) editor.value = "manual edit";
      if (route === "sent") data.deadline = now + 600000;
      if (route === "progress")
        Object.assign(data, { stage: "recovering", deadline: now + 300000 });
      if (route === "reply") {
        if (!tries++) return req.onerror();
        delivered = JSON.parse(req.data);
        done();
      }
      req.onload({ status: 200, responseText: JSON.stringify(data) });
    },
  };
  vm.runInNewContext(render(site), context);
  await complete;
  return { delivered, uploads, clicks, tries, clickedAt };
}
test("后台上传六分钟，回复超过十分钟，第一次回传失败仍只发送一次", async () => {
  const r = await simulate(360000);
  assert.equal(r.delivered.text, "new answer", r.delivered.error);
  assert.equal(r.uploads, 1);
  assert.ok(r.clickedAt >= 362000);
  assert.equal(r.clicks, 1);
  assert.equal(r.tries, 2);
});
test("上传超时或最终确认时输入变化均不发送", async () => {
  for (const r of [await simulate(950000), await simulate(3000, true)]) {
    assert.ok(r.delivered.error);
    assert.equal(r.clicks, 0);
    assert.equal(r.uploads, 1);
  }
});

for (const [name, features, withFile] of [
  ["仅发送", [], false],
  ["附件加发送", ["upload"], true],
  ["文字单轮问答", ["reply"], false],
  ["附件单轮问答", ["reply", "upload"], true],
]) {
  test("最小站点：" + name + "，回传失败不重复点击", async () => {
    const r = await simulate(0, false, features, withFile);
    assert.equal(r.delivered.error, undefined);
    assert.equal(r.clicks, 1);
    assert.equal(r.uploads, Number(withFile));
    assert.equal(r.tries, 2);
    if (features.includes("reply")) assert.equal(r.delivered.text, "new answer");
    else assert.match(r.delivered.text, /已点击发送.*未确认送达/);
  });
}
