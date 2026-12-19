const readyMode = () => true;
function picker() {
  throw Error("当前 Claude 模板使用页面已选模型");
}
function readAnswer() {
  const response = latest();
  const blocks = [...(response?.querySelectorAll?.(sel.content) ?? [])];
  return blocks.map((el) => el.innerText.trim()).join("\n\n") || normalAnswer();
}
