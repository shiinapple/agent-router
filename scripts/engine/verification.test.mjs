import test from "node:test";
import assert from "node:assert/strict";
import { verifySite } from "./verification.mjs";

const site = {features:["upload"], auto:true};
const inspect = checks => verifySite("web", site, {alias:"web", checks});
test("仅点击与送达分开，缺少回复不影响附件验收", () => {
  const rows = inspect({send:"通过", upload:"通过", reply:"不支持", paired:"失败"});
  assert.deepEqual(rows.slice(1,7).map(r=>r[1]), ["失败","未验证","通过","未验证","不支持","通过"]);
});
test("未观察或旧配置不推定通过或不支持", () => {
  for (const config of [site, {}])
    assert.ok(verifySite("web", config).every(r=>r[1]==="未验证"));
});
test("拒绝错站、未知字段、未启用却报通过或将发送标成不支持", () => {
  assert.throws(()=>verifySite("web",site,{alias:"other",checks:{}}));
  for (const checks of [{raw:"通过"},{send:"不支持"},{reply:"通过"},{login:"unknown"}])
    assert.throws(()=>inspect(checks));
});
