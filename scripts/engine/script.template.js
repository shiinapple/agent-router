// ==UserScript==
// @name         Web Agent · Codex Bridge
// @namespace    cn.shiinapple
// @version      0.8.0
// @match        __MATCH__
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @noframes
// @updateURL    none
// @downloadURL  none
// ==/UserScript==
// Adapted from ChuTM/gemini-bridge 5b7acfd, AGPL-3.0.
// Modified for Safari, zh-CN, one isolated task at a time, authenticated polling.
(() => {
  "use strict";
  if (window.top !== window.self) return;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const site = __SITE__;
  const sel = site.selectors;
  const gem = site.profile === "gemini";
  const ticket =
    site.auto && location.href.startsWith(site.url + "#web-agent=")
      ? location.hash.match(/^#web-agent=([a-f0-9-]{36})$/)?.[1]
      : "";
  let conversation = "";
  const atHome = () =>
    conversation
      ? location.href === conversation
      : location.href === site.url ||
        (!!ticket && location.href === site.url + "#web-agent=" + ticket);
  if ((site.auto && !ticket) || !atHome()) return;
  const isAttached = (el) => !!el && el.isConnected;

  // Gemini's composer is a <rich-textarea>. The editor inside it is the
  // deepest contenteditable; other selectors are just fallbacks.
  const EDITOR_SELECTORS = gem
    ? [
        '[contenteditable=true][aria-label*="Gemini"]',
        "rich-textarea .ql-editor[contenteditable=true]",
        '[contenteditable=true][data-placeholder*="Gemini"]',
        sel.editor,
      ]
    : [sel.editor];

  function pickBest(list, { requireVisible = false } = {}) {
    const usable = Array.from(list).filter((el) =>
      requireVisible
        ? el.isConnected && el.getClientRects().length > 0
        : isAttached(el),
    );
    if (usable.length === 0) return null;
    // Deepest match: the editor itself, not its wrapper.
    const deepest = usable.filter(
      (el) => !usable.some((other) => other !== el && el.contains(other)),
    );
    const pool = deepest.length ? deepest : usable;
    // The composer lives at the bottom of the page.
    return pool.sort(
      (a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top,
    )[0];
  }

  // Re-checks up to `timeoutMs`: the composer may not be rendered yet, or may
  // be mid-rebuild after a chat switch.
  async function waitFor(fn, timeoutMs, intervalMs = 100) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > deadline) return null;
      await sleep(intervalMs);
    }
  }

  // Returns { editor, box }. `box` is the <rich-textarea> element or, failing
  // that, whatever contains the editor.
  function findEditor() {
    for (const sel of EDITOR_SELECTORS) {
      const editor = pickBest(document.querySelectorAll(sel), {
        requireVisible: true,
      });
      if (editor) {
        return {
          editor,
          box: editor.closest("rich-textarea") || editor.parentElement,
        };
      }
    }
    return null;
  }

  // Find the composer, retrying until the timeout. Used by every action.
  async function requireEditor(timeoutMs = 15000) {
    const found = await waitFor(findEditor, timeoutMs, 150);
    if (!found) throw new Error("rich-textarea not found after retrying");
    return found;
  }

  function findSendButton() {
    const btn = pickBest(document.querySelectorAll(sel.send), {
      requireVisible: true,
    });
    if (!btn) return null;
    if (btn.disabled || btn.getAttribute("aria-disabled") === "true")
      return null;
    return btn;
  }

  function findStopButton() {
    return pickBest(document.querySelectorAll(sel.stop), {
      requireVisible: true,
    });
  }
  // Sets the value of a native <textarea>/<input> through the prototype setter,
  // so the page's own value-tracking (Angular, Polymer) sees the change.
  function setNativeValue(el, text) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, text);
    else el.value = text;
  }

  // Inserts text at the caret via the editing command, falling back to a
  // manual range insert when execCommand is unavailable or refuses.
  function insertText(chunk) {
    try {
      if (document.execCommand("insertText", false, chunk)) return;
    } catch (_) {}
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const node = document.createTextNode(chunk);
    range.deleteContents();
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // Types the text through real `beforeinput`/`input` events. Gemini's Angular
  // layer reacts to those; a bare DOM mutation leaves its model empty, which
  // keeps the send button disabled even though the text looks present.
  function typeIntoEditor(editor, text) {
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(gem);
    sel.removeAllRanges();
    sel.addRange(range);

    const fire = (type, data) => {
      editor.dispatchEvent(
        new InputEvent(type, {
          bubbles: true,
          cancelable: type === "beforeinput",
          composed: true,
          inputType: "insertText",
          data,
        }),
      );
    };

    const rows = text.split("\n");
    rows.forEach((line, i) => {
      if (line) {
        fire("beforeinput", line);
        insertText(line);
        fire("input", line);
      }
      if (i < rows.length - 1) {
        insertText("\n");
      }
    });
  }

  // Fills the composer so Gemini's own model has the text and the send button
  // becomes enabled. Never uses innerHTML: the page enforces Trusted Types,
  // which rejects string assignment.
  function writeEditor(editor, text) {
    editor.focus();

    if (
      editor instanceof HTMLTextAreaElement ||
      editor instanceof HTMLInputElement
    ) {
      setNativeValue(editor, text);
    } else {
      typeIntoEditor(editor, text);
    }

    editor.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        composed: true,
        data: text,
        inputType: "insertText",
      }),
    );
    editor.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.style.cssText =
    "position:fixed;left:50%;top:8px;z-index:2147483646;padding:6px 12px;border-radius:20px;background:#173c43;color:white;border:1px solid #76c1bf;font-size:13px";
  document.body.append(btn);
  let active = false,
    busy = false;
  let timer;
  let jobId = "",
    progress = 0;
  const label = (s) =>
    (btn.textContent =
      "Codex · " + (jobId ? jobId.slice(0, 8) + " · " : "") + s);
  label("启用");
  const request = (path, data) =>
    new Promise((resolve, reject) => {
      const fail = () => reject(Error("连接失败"));
      GM_xmlhttpRequest({
        method: data ? "POST" : "GET",
        url: "http://127.0.0.1:43182/" + path,
        headers: {
          ...(ticket ? { "X-Web-Task": ticket } : {}),
          "X-Job-ID": jobId,
          "X-Progress": String(progress),
          "X-Hidden": document.hidden ? "1" : "0",
          "X-Bridge-Version": "0.8.0",
          "X-Bridge-Key": "__LOCAL_KEY__",
          "Content-Type": "application/json",
        },
        timeout: 8000,
        anonymous: true,
        data: data ? JSON.stringify(data) : undefined,
        onload: (r) => {
          try {
            if (r.status !== 200) return fail();
            resolve(JSON.parse(r.responseText));
          } catch {
            fail();
          }
        },
        onerror: fail,
        ontimeout: fail,
      });
    });
  // Retry only the delivery of an existing answer, never the send action.
  async function deliver(body) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request("reply", body);
      } catch (e) {
        if (attempt >= 4) throw e;
        label("重试回传，不重新发送");
        await sleep(1000 * 2 ** attempt);
      }
    }
  }
  async function stage(name) {
    const info = await request(name);
    if (info.id !== jobId || Date.now() >= info.deadline)
      throw Error("任务已失效，检查原页面");
    return info;
  }
  function empty() {
    const el = findEditor()?.editor;
    return (
      atHome() &&
      el &&
      !document.querySelector(
        [sel.history, sel.response, sel.attachments].join(","),
      ) &&
      !(el.value || el.innerText || "").trim()
    );
  }
  function latest() {
    return (
      [...document.querySelectorAll(sel.response)].at(-1) ||
      document.querySelector(sel.response)
    );
  }
  function normalAnswer() {
    const r = latest();
    return (r?.querySelector(sel.content) || r)?.innerText?.trim();
  }
  /* ADAPTER */
  function attachmentNodes(name) {
    // Match the complete filename on a visible chip, never conversation prose.
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exact = new RegExp(
      "(?:^|[^\\p{L}\\p{N}_.-])" + escaped + "(?=$|[^\\p{L}\\p{N}_.-])",
      "u",
    );
    const query = [
      sel.attachments,
      "[aria-label]",
      "[data-file-name]",
      "[title]",
      "file-preview",
      "file-chip",
      "attachment-preview",
    ].join(",");
    return [...document.querySelectorAll(query)].filter((el) => {
      if (
        !el.getClientRects().length ||
        el.closest(sel.history + ",aside,nav,[role=navigation]")
      )
        return false;
      const chip = el.matches(
        sel.attachments + ",file-preview,file-chip,attachment-preview",
      );
      const label = el.getAttribute("aria-label") || "";
      if (
        !chip &&
        !el.hasAttribute("data-file-name") &&
        !/移除|附件|删除文件|remove|file|upload/i.test(label) &&
        !el.closest("form,input-area,rich-textarea")
      )
        return false;
      return [
        label,
        el.title,
        el.getAttribute("data-file-name"),
        chip ? el.innerText : "",
      ].some((v) => v && exact.test(v));
    });
  }
  function uploading() {
    const selector = [
      '[role="progressbar"]',
      "progress",
      '[aria-busy="true"]',
      '[data-uploading="true"]',
      "mat-spinner",
      "mat-progress-spinner",
      ".uploading",
      ".upload-progress",
      '[aria-label*="上传中"]',
      '[aria-label*="uploading" i]',
    ].join(",");
    return [...document.querySelectorAll(selector)].some(
      (el) =>
        el.getClientRects().length &&
        !el.closest(sel.history + ",aside,nav") &&
        el.closest(
          sel.attachments +
            ",form,input-area,rich-textarea,file-preview,file-chip,attachment-preview",
        ),
    );
  }
  async function upload(file, deadline) {
    label("正在附加文件");
    const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], file.name, { type: file.type }));
    const editor = findEditor().editor;
    const stem = file.name.slice(0, file.name.lastIndexOf("."));
    // Gemini renders a type badge and a separate "close <stem>" button.
    // A new button is required for each file, including a.txt plus a.md.
    const count = () =>
      [
        ...document.querySelectorAll(
          "button[aria-label],[role=button][aria-label]",
        ),
      ].filter((el) => {
        const label = el.getAttribute("aria-label")?.trim();
        return (
          el.getClientRects().length &&
          !el.closest(sel.history + ",aside,nav") &&
          ["close ", "Close ", "移除 ", "删除 "].some(
            (prefix) => label === prefix + stem,
          )
        );
      }).length;
    const oldCount = gem ? count() : 0;
    const shown = () =>
      attachmentNodes(file.name).length > 0 || (gem && count() > oldCount);
    if (shown()) throw Error("输入区已含同名附件");
    const input = () =>
      [...document.querySelectorAll(sel.fileInput || "input[type=file]")].find(
        (b) =>
          !b.disabled &&
          !b.capture &&
          (!b.accept ||
            b.accept.includes("*") ||
            b.accept.includes(file.type) ||
            b.accept.includes("." + file.name.split(".").pop())),
      );
    const attach = (b) => {
      b.files = dt.files;
      b.dispatchEvent(new Event("change", { bubbles: true }));
    };
    if (input()) attach(input());
    else if (sel.fileInput) throw Error("找不到指定上传控件，未上传");
    else {
      editor.focus();
      editor.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: dt,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
      // A slow paste can already be uploading. Never drop the same file again.
    }
    if (!(await waitFor(shown, Math.max(0, deadline - Date.now()), 500)))
      throw Error("未确认附件，检查浏览器，不要重复上传");
    progress++;
    if (
      !atHome() ||
      !findEditor() ||
      (findEditor().editor.innerText || "").trim()
    )
      throw Error("附件状态异常");
    return shown;
  }
  async function download(wanted) {
    label("等待生成文件");
    const stem = wanted.split(".")[0];
    const visible = (el) => el.getClientRects().length && !el.disabled;
    const buttons = () =>
      [...document.querySelectorAll("button,[role=button],a")].filter(visible);
    const name = (b) =>
      [b.getAttribute("aria-label"), b.title, b.innerText]
        .filter(Boolean)
        .join(" ")
        .trim();
    const card = await waitFor(
      () =>
        buttons().find(
          (b) =>
            name(b).includes(stem) && /打开|Open|下载|Download/i.test(name(b)),
        ),
      14000,
    );
    if (!card)
      throw Error(
        "未发现指定文件卡片 " +
          wanted +
          " " +
          buttons()
            .filter((b) => /打开“|下载|Download/.test(name(b)))
            .map(name)
            .join("|")
            .slice(0, 130),
      );
    card.click();
    if (!/下载|Download/i.test(name(card))) {
      await waitFor(
        () =>
          document.body.innerText.includes(wanted) &&
          (/无法预览|无法加载|网络连接受限/.test(document.body.innerText) ||
            buttons().filter((b) => name(b) === "下载").length > 1),
        9000,
      );
      await sleep(1500);
      const dl = await waitFor(
        () =>
          document.body.innerText.includes(stem) &&
          buttons().find((b) =>
            /^(下载|Download)( 下载| Download)?$/i.test(name(b)),
          ),
        15000,
      );
      if (!dl)
        throw Error(
          "预览未出现下载按钮 " +
            buttons()
              .filter((b) => /下载|Download/.test(name(b)))
              .map(name)
              .join("|")
              .slice(0, 130),
        );
      dl.click();
    }
    await sleep(1200);
  }
  async function run(job) {
    jobId = job.id;
    progress = 0;
    const beat = () => request("progress").catch(() => {});
    const heartbeat = setInterval(beat, 10000);
    document.addEventListener?.("visibilitychange", beat);
    try {
      const text = await ask(job);
      if (job.wanted) {
        await stage("downloading");
        await download(job.wanted);
      }
      return text;
    } finally {
      clearInterval(heartbeat);
      document.removeEventListener?.("visibilitychange", beat);
    }
  }
  async function ask(job) {
    if (job.inspect)
      return site.picker === "current"
        ? "使用当前页面已选模型"
        : picker(undefined, true);
    const before = [...document.querySelectorAll(sel.response)];
    const previous = conversation ? readAnswer() : null;
    const promptText = job.prompt.trim().replace(/\s+/g, " ");
    function newResponse(response, text) {
      if (!conversation) return true;
      const nodes = [...document.querySelectorAll(sel.response)];
      if (nodes.length > before.length && !before.includes(response))
        return true;
      // A virtualized chat can reuse an answer node. Require evidence of this exact new turn.
      if (!text || text === previous) return false;
      const current = history();
      return (
        current.length > snapshot.length &&
        current
          .slice(snapshot.length)
          .some((t) => t?.trim().replace(/\s+/g, " ") === promptText)
      );
    }
    if (job.power) await picker(job.power, false, job.choice);
    if (!safePage()) throw Error("页面状态已变");
    const guards = [];
    const uploads = job.files ?? (job.file ? [job.file] : []);
    const limit = uploads.length
      ? (await stage("uploading")).deadline
      : job.deadline;
    for (const f of uploads) {
      if (Date.now() >= limit || !atHome() || (conversation && !unchanged()))
        throw Error("附件上传前状态已改变");
      guards.push(await upload(f, limit));
    }
    const attached = guards.length
      ? () => guards.every((check) => check())
      : null;
    const { editor } = await requireEditor();
    if (
      !atHome() ||
      (editor.value || editor.innerText || "").trim() ||
      (conversation && !unchanged()) ||
      Date.now() >= limit
    )
      throw Error("上传期间页面变化或超时，未发送");
    writeEditor(editor, job.prompt);
    let readySince = 0;
    if (attached) label("等待附件就绪");
    const send = await waitFor(
      () => {
        const button = findSendButton();
        if (!attached) return button;
        if (!button || !attached() || uploading()) {
          readySince = 0;
          return null;
        }
        readySince ||= Date.now();
        return Date.now() - readySince >= 2000 ? button : null;
      },
      attached ? Math.max(0, limit - Date.now()) : 10000,
      300,
    );
    if (!send)
      throw Error(
        "无法定位发送按钮 " +
          editor.tagName +
          " " +
          editor.className +
          " " +
          editor.getAttribute("aria-label"),
      );
    if ((editor.value || editor.innerText || "").trim() !== job.prompt.trim())
      throw Error("输入内容不匹配");
    if (
      !atHome() ||
      (attached && !attached()) ||
      (conversation
        ? !unchanged()
        : document.querySelector(
            (attached
              ? [sel.history, sel.response]
              : [sel.history, sel.response, sel.attachments]
            ).join(","),
          ))
    )
      throw Error("页面已改变");
    if (Date.now() >= limit) throw Error("派发超时，未发送");
    const permit = await stage("check");
    if (
      !atHome() ||
      !send.isConnected ||
      findSendButton() !== send ||
      (attached && (!attached() || uploading())) ||
      (conversation
        ? !unchanged()
        : document.querySelector([sel.history, sel.response].join(","))) ||
      (editor.value || editor.innerText || "").trim() !== job.prompt.trim() ||
      Date.now() >= permit.deadline
    )
      throw Error("页面已变化，未发送");
    send.click();
    let sent;
    try {
      sent = await stage("sent");
    } catch {
      sent = await stage("progress");
      if (!["sent", "recovering"].includes(sent.stage))
        throw Error("可能已发送，请核对原网页，勿重发");
    }
    if (!site.supports.reply) {
      label("已点击发送");
      return "已点击发送；本站未启用回复读取，未确认送达。请核对原页面，勿重复发送。";
    }
    let deadline = sent.deadline;
    label("等待回复");
    let last = "",
      since = 0;
    let recovering = sent.stage === "recovering";
    for (let i = 0; ; i++) {
      if (Date.now() >= deadline) {
        if (recovering) break;
        // A progress request can reach the broker just before its deadline.
        let resume = await request("progress");
        if (resume.id === jobId && resume.stage === "sent") {
          await sleep(250);
          resume = await request("progress");
        }
        if (resume.id !== jobId || Date.now() >= resume.deadline) break;
        if (resume.stage !== "recovering") break;
        recovering = true;
        deadline = resume.deadline;
        label("继续收取原回复");
      }
      await sleep(500);
      if (
        location.origin !== new URL(site.url).origin ||
        (conversation && !atHome())
      )
        throw Error("会话页面已改变，勿重发");
      const response = latest();
      const text = readAnswer();
      if (i % 6 === 0) label(text ? "核对回复" : "等待正文");
      if (
        !text ||
        !newResponse(response, text) ||
        findStopButton() ||
        (site.profile !== "chat" &&
          (response?.matches(sel.busy) || response?.querySelector(sel.busy)))
      ) {
        since = 0;
        continue;
      }
      if (text !== last || !since) {
        progress++;
        since = Date.now();
        last = text;
      }
      if (Date.now() - since > 3500) return text;
    }
    throw Error("等待完整答复超时，请检查原网页，不要重复发送");
  }
  async function poll() {
    if (!active) return;
    if (!empty()) {
      active = false;
      label("需要空白对话");
      return;
    }
    let job;
    try {
      job = await request("poll");
      if (!active) return;
      if (job.id) {
        busy = true;
        label("正在发送");
        let result;
        try {
          result = { text: await run(job) };
        } catch (e) {
          result = { error: e.message };
        }
        await deliver({ id: job.id, ...result });
        label(result.error || "已完成");
        active = false;
      } else label("已连接");
    } catch {
      label(job?.id ? "回传失败" : "等待本机");
      if (job?.id) active = false;
    } finally {
      busy = false;
      if (active) timer = setTimeout(poll, 2000);
    }
  }
  let snapshot = [];
  function history() {
    return [...document.querySelectorAll(sel.history)].map(
      (el) => el.innerText,
    );
  }
  function unchanged() {
    return JSON.stringify(snapshot) === JSON.stringify(history());
  }
  function safePage() {
    if (!conversation) return empty();
    const el = findEditor()?.editor;
    return (
      atHome() &&
      unchanged() &&
      el &&
      !(el.value || el.innerText || "").trim() &&
      !findStopButton()
    );
  }
  if (ticket) {
    label("等待专用页面");
    (async () => {
      const ready = await waitFor(
        () => atHome() && findEditor() && readyMode(),
        40000,
        300,
      );
      try {
        if (ready) await sleep(700);
        let until = Date.now() + 30000;
        while (Date.now() < until) {
          let job;
          try {
            job = await request("poll");
          } catch (e) {
            if (!conversation) throw e;
            // A temporary local disconnect must not silently lose the tab.
            let recovered = false;
            for (let retry = 0; retry < 3; retry++) {
              await sleep(1500);
              try {
                job = await request("poll");
                recovered = true;
                break;
              } catch {}
            }
            if (!recovered) throw e;
          }
          if (!job.id) {
            if (!conversation) return label("任务已结束");
            await sleep(2000);
            continue;
          }
          jobId = job.id;
          let result;
          try {
            if (!ready || !safePage())
              throw Error("登录失效、页面变化或已有草稿");
            if (Boolean(job.follow) !== Boolean(conversation))
              throw Error("会话状态不一致");
            result = { text: await run(job) };

            if (job.keep) {
              if (
                location.origin !== new URL(site.url).origin ||
                !history().length
              )
                throw Error("无法确认会话");
              conversation = location.href;
              snapshot = history();
            }
          } catch (e) {
            result = { error: e.message };
          }
          await deliver({ id: job.id, ...result });
          label(result.error || (job.keep ? "等待追问" : site.supports.reply ? "已完成" : "已点击发送"));
          if (result.error || !job.keep) return;
          until = Date.now() + (job.idleMs ?? 600000);
          await sleep(1200);
        }
        label("会话已结束");
      } catch {
        label("任务结束或本机连接失败");
      }
    })();
    return;
  }
  btn.onclick = (e) => {
    if (!e.isTrusted || busy) return;
    if (active) {
      clearTimeout(timer);
      active = false;
      label("启用");
      return;
    }
    if (!empty()) {
      label("请先打开新对话");
      return;
    }
    active = true;
    label("等待本机");
    poll();
  };
})();
