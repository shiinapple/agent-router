import { capabilities } from "./adapters/catalog.mjs";

const labels = {
  client: "客户端加载 MCP", paired: "网页脚本配对", login: "登录状态",
  send: "点击发送（不代表送达）", delivery: "页面确认送达", reply: "读取回复",
  upload: "附件上传", followUp: "同会话追问", pdf: "PDF 下载", docx: "Word 下载",
  model: "切换模型", reconnect: "真实断线后恢复",
};

// Only accept fixed labels. Never copy page text or credentials into a report.
export function verifySite(alias, site, input = {alias, checks: {}}) {
  if (!site) throw Error("找不到已配对的网页站点");
  const { features, declared } = capabilities(site);
  if (input?.alias !== alias || !input.checks || typeof input.checks !== "object" ||
      Array.isArray(input.checks) || Object.keys(input).some(k => !["alias","checks"].includes(k)) ||
      Object.keys(input.checks).some(k => !Object.hasOwn(labels, k)))
    throw Error("验收记录别名或字段不匹配");
  return Object.entries(labels).map(([key, name]) => {
    const disabled = features[key] === false;
    const result = input.checks[key];
    if (result !== undefined && !["通过","失败","未验证","不支持"].includes(result))
      throw Error("未知验收状态 " + key);
    if (disabled && ["通过","失败"].includes(result))
      throw Error("记录与未启用的能力冲突 " + key);
    if (result === "不支持" && (!disabled || !declared))
      throw Error("需先更新站点能力清单并重新配对 " + key);
    return [name, result ?? "未验证", disabled ? "未启用" :
      !declared && Object.hasOwn(features,key) ? "旧配置未声明能力" : ""];
  });
}
