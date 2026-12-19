// Generic pages keep their own active model. Never guess an unknown model picker.
const readyMode = () => true;
function picker() {
  throw Error("通用模板沿用页面当前模型");
}
const readAnswer = normalAnswer;
