/** Model names belong to the web UI. Never infer a backend from the mirror host. */
export const mx = "https://www.mxoai.cn/app";
export const xy = "https://xlnode.xychatai.com/";
const gemini = [
  ["Neon", "low"],
  ["Neon", "medium"],
  ["Neon", "high"],
  ["氦"],
  ["自动"],
];
const chat = [
  ["6.2 Sol", "instant"],
  ["6.2 Sol", "medium"],
  ["6.2 Sol", "high"],
  ["6.3 Astra", "light"],
  ["6.3 Astra", "medium"],
];
export const aliases = { chatgpt: "chat" };
export function capabilities(site) {
  const { url, profile } = site;
  const known = url === mx || url === xy;
  const choices = url === mx ? gemini : url === xy ? chat : [];
  return {
    profile,
    url,
    choices,
    automatic: known || site.auto === true,
    defaultModel: choices[0] ?? "current",
    picker: choices.length ? profile : "current",
    files: true,
  };
}
export function resolveChoice(site, { power, model, effort }) {
  const { choices } = capabilities(site);
  if (!choices.length) {
    if (power !== undefined || model !== undefined || effort !== undefined)
      throw Error("此页面仅支持当前模型，不能指定档位");
    return {};
  }
  if (power !== undefined) {
    if (
      site.profile !== "chat" ||
      !Number.isInteger(power) ||
      power < 1 ||
      power > choices.length ||
      model !== undefined ||
      effort !== undefined
    )
      throw Error("无效档位");
    return { power, choice: choices[power - 1] };
  }
  const index = choices.findIndex(
    ([m, e]) =>
      m === (model ?? choices[0][0]) &&
      e === (effort ?? choices.find((c) => c[0] === m)[1]),
  );
  if (index < 0) throw Error("不支持指定的模型与强度组合");
  return { power: index + 1, choice: choices[index] };
}
