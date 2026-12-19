const readyMode = () =>
  site.picker === "current" ||
  document.querySelector(
    'button[aria-label="Select ChatGPT model"]:not(:disabled),button[aria-label="选择 ChatGPT 模型"]:not(:disabled),button[aria-label="选择模型"]:not(:disabled)',
  );
async function picker(power, inspect, choice) {
  const trigger = document.querySelector(
    'button[aria-label="Select ChatGPT model"], button[aria-label="选择 ChatGPT 模型"],button[aria-label="选择模型"]',
  );
  if (!trigger) throw Error("未找到模型按钮");
  trigger.click();
  const menu = await waitFor(() => document.querySelector("[role=menu]"), 1600);
  if (!menu) throw Error("未打开模型菜单");
  const control = () =>
    menu.querySelector(
      '[aria-label="Power"],[role=slider],[role=menuitemradio]',
    ) || document.activeElement;
  function state() {
    const slider = control();
    const txt = [
      menu.textContent,
      slider?.getAttribute("aria-valuetext"),
      slider?.getAttribute("aria-label"),
    ].join(" ");
    const m = txt.match(
      /(Instant|Light|Medium|High|Heavy|Extra High),?\s*(\d+)\s*(?:of|\/)\s*(\d+)/i,
    );
    const n = Number(m?.[2]);
    if (!n || n > Number(m[3]) || Number(m[3]) > 12)
      throw Error("无法读取档位 " + txt.slice(0, 90));
    return {
      position: n,
      total: Number(m[3]),
      effort: m[1],
      label: menu.innerText.trim().slice(0, 90),
    };
  }
  async function move(n) {
    for (let i = 0; i < 13; i++) {
      const old = state().position;
      if (old === n) return state();
      const key = old < n ? "ArrowRight" : "ArrowLeft";
      const el = control();
      if (!menu.contains(el)) throw Error("无法定位滑杆");
      el.focus();
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code: key,
          bubbles: true,
          cancelable: true,
        }),
      );
      await sleep(350);
      if (state().position === old) throw Error("档位调整失败");
    }
    throw Error("无法确认目标档位");
  }
  let original;
  try {
    await sleep(300);
    original = state().position;
    if (inspect) {
      const levels = [];
      for (let n = 1; n <= state().total; n++) levels.push(await move(n));
      return JSON.stringify({ original, levels });
    }
    if (choice) {
      const matches = () =>
        state().label.includes(choice[0]) &&
        state().effort.toLowerCase() === choice[1];
      if (!matches()) {
        for (let n = 1; n <= state().total; n++) {
          await move(n);
          if (matches()) break;
        }
        if (!matches()) {
          await move(original);
          throw Error("未找到指定模型和档位");
        }
      }
      power = state().position;
    }
    await move(power);
    const chosen = state();
    if (
      choice &&
      (!chosen.label.includes(choice[0]) ||
        chosen.effort.toLowerCase() !== choice[1])
    )
      throw Error("站点档位已变，停止发送");
    if (chosen.position !== power) throw Error("模型校验失败");
  } finally {
    try {
      if (inspect && original) await move(original);
    } finally {
      if (menu.isConnected) {
        control().dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            code: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        );
        await sleep(350);
      }
      if (menu.isConnected) {
        document.body.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true }),
        );
        await sleep(350);
      }
    }
  }
  if (menu.isConnected) throw Error("模型菜单未关闭");
}
function readAnswer() {
  const response = latest();
  const node = response?.querySelector(sel.content) || response;
  if (site.profile !== "chat" || !document.body?.querySelectorAll)
    return node?.innerText?.trim();
  const roots = [document.body];
  for (const root of roots)
    for (const el of root.querySelectorAll("*"))
      if (el.shadowRoot) roots.push(el.shadowRoot);
  const all = (q) => roots.flatMap((r) => [...r.querySelectorAll(q)]);
  const headings = all("h1,h2,h3,h4,h5,h6,[role=heading]");
  const heading = headings.findLast((h) =>
    /ChatGPT (said|says|说|回复)/i.test(h.textContent),
  );
  const buttons = all("button,[role=button]");
  const copy = buttons.find(
    (b) =>
      /^(Copy|复制)$/i.test(
        b.getAttribute("aria-label") || b.title || b.textContent.trim(),
      ) &&
      (!heading || heading.compareDocumentPosition(b) & 4),
  );
  const boxes = all(
    ".markdown, [data-message-author-role=assistant], [data-turn=assistant], [data-testid^=conversation-turn-]",
  ).filter(
    (el) =>
      el.getClientRects().length &&
      !el.closest("[data-message-author-role=user]") &&
      (!heading ||
        heading.compareDocumentPosition(el) & 4 ||
        el.contains(heading)),
  );
  const answer =
    boxes.findLast((el) => el.matches(".markdown")) ||
    boxes.findLast((el) => el.matches("[data-message-author-role=assistant]"));
  if (answer?.innerText?.trim()) return answer.innerText.trim();
  if (heading && copy && heading.getRootNode() === copy.getRootNode()) {
    const range = document.createRange();
    range.setStartAfter(heading);
    range.setEndBefore(copy);
    const fragment = range.cloneContents();
    fragment
      .querySelectorAll("button,svg,style,script,[hidden], [aria-hidden=true]")
      .forEach((n) => n.remove());
    const out = fragment.textContent.trim();
    if (out) return out;
  }
  if (heading) {
    let n = heading;
    while (n && n !== document.body) {
      const next = n.nextElementSibling;
      if (
        next?.innerText?.trim() &&
        !next.matches("aside,nav,footer,form") &&
        !next.querySelector("textarea,[contenteditable]")
      )
        return next.innerText.trim();
      n = n.parentElement;
    }
  }
  return node?.innerText?.trim();
}
