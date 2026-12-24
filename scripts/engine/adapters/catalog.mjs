/** Model names belong to the web UI. Never infer a backend from the mirror host. */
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
// Explicit features are an allowlist. Preserve old pairings without claiming verification.
const optional = ["reply", "upload", "followUp", "pdf", "docx"];
export function normalizeFeatures(features) {
  if (features === undefined) return undefined;
  if (!Array.isArray(features) || features.some(f => !optional.includes(f)))
    throw Error("features 只允许 reply、upload、followUp、pdf、docx");
  if (!features.includes("reply") && features.some(f => f !== "upload"))
    throw Error("追问或下载需要 reply");
  return optional.filter(f => features.includes(f));
}
export function requireFeatures(site, args) {
  const { features: f } = capabilities(site);
  if (!f.upload && (args.uploadName != null || args.uploadNames != null || args.attachment != null))
    throw Error("本站不支持上传附件，未发送");
  if (!f.followUp && (args.keepSession || args.sessionId || args.replyTo))
    throw Error("本站不支持多轮追问，未发送");
  if (args.receive && !f.reply) throw Error("本站仅发送，不支持收件，未发送");
  if (["pdf", "docx"].includes(args.receive) && !f[args.receive])
    throw Error("本站不支持下载 " + args.receive + "，未发送");
}
export function capabilities(site) {
  const { url, profile } = site;
  const enabled = normalizeFeatures(site.features) ?? optional;
  const features = Object.fromEntries(optional.map(f => [f, enabled.includes(f)]));
  const choices = site.usePreset
    ? profile === "gemini" ? gemini : profile === "chat" ? chat : []
    : [];
  return {
    profile,
    url,
    choices,
    automatic: site.auto === true,
    defaultModel: choices[0] ?? "current",
    picker: choices.length ? profile : "current",
    files: features.upload,
    declared: site.features !== undefined,
    features: { send: true, ...features, followUp: features.followUp && site.auto === true,
      model: choices.length > 0 },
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
