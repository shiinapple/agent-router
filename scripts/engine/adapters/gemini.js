const modeButton = () =>
  document.querySelector(
    'button[aria-label*="模式选择器"],button[aria-label*="模式选择"],button.input-area-switch',
  );
async function gemPicker(inspect, choice) {
  const info = (b) =>
    [b?.innerText, b?.getAttribute("aria-label"), b?.title]
      .filter(Boolean)
      .join(" ")
      .trim();
  const items = () =>
    Array.from(
      document.querySelectorAll(
        "[role=menuitem],[role=menuitemradio],[role=option],.cdk-overlay-pane button",
      ),
    ).filter((b) => b.getClientRects().length);
  const find = (s) => items().find((b) => info(b).includes(s));
  const open = async () => {
    modeButton().click();
    await waitFor(() => find("Neon"), 2500);
  };
  await open();
  const summary = () =>
    [info(modeButton()), ...items().map(info)].join(" | ").slice(0, 450);
  if (inspect) {
    const result = summary();
    modeButton().click();
    return result;
  }
  const [model, level] = choice;
  const expected = { low: "低", medium: "中", high: "高" }[level];
  if (!info(modeButton()).includes(model)) {
    const item = find(model);
    if (!item) throw Error("无法识别模式 " + summary());
    item.click();
    await sleep(650);
    if (!info(modeButton()).includes(model))
      throw Error("模式未确认 " + info(modeButton()));
    if (!find("Neon")) await open();
  }
  if (expected) {
    const effort = find("思考等级");
    if (!effort) throw Error("找不到思考等级 " + summary());
    if (!info(effort).includes(expected)) {
      effort.click();
      await sleep(400);
      const option = items().find(
        (b) => b.innerText.trim().split(/\s/)[0] === expected,
      );
      if (!option) throw Error("等级未识别 " + summary());
      option.click();
      await sleep(550);
      if (!find("Neon")) await open();
      const selected = () => {
        const b = items().find(
          (b) => b.innerText.trim().split(/\s/)[0] === expected,
        );
        return (
          b &&
          (b.getAttribute("aria-checked") === "true" ||
            b.getAttribute("aria-selected") === "true" ||
            info(b).includes("已选中"))
        );
      };
      if (!selected()) {
        find("思考等级")?.click();
        await sleep(500);
      }
      if (!selected()) throw Error("无法确认思考等级 " + summary());
    }
  }
  if (find("Neon")) modeButton().click();
  await sleep(400);
  if (!info(modeButton()).includes(model)) throw Error("模式已改变");
}
const readyMode = () => site.picker === "current" || modeButton();
const picker = (_, inspect, choice) => gemPicker(inspect, choice);
const readAnswer = normalAnswer;
