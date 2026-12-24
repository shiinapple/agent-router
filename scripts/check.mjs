import { fileURLToPath } from "node:url";
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const child = spawn(process.execPath, [fileURLToPath(new URL("./engine/bridge.mjs", import.meta.url))], { stdio: ['pipe','pipe','inherit'] });
const lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
const timer = setTimeout(() => child.kill(), 10000);
const send = msg => child.stdin.write(JSON.stringify({jsonrpc:'2.0', ...msg}) + '\n');
async function rpc(id, method, params) {
  send({id, method, params});
  const msg = JSON.parse((await lines.next()).value);
  assert.equal(msg.id, id);
  assert.ok(msg.result && !msg.result.isError);
  return msg.result;
}
try {
  await rpc(1,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'check',version:'1'}});
  send({method:'notifications/initialized'});
  const {tools} = await rpc(2,'tools/list',{});
  for (const name of ['list_agents','web_agent_status','submit_web_task','web_task_result','ask_agent'])
    assert.ok(tools.some(t => t.name === name));
  const result = await rpc(3,'tools/call',{name:'list_agents',arguments:{}});
  assert.ok(Array.isArray(JSON.parse(result.content[0].text).profiles));
  console.log('本机 MCP 检查通过');
} finally {
  clearTimeout(timer);
  child.stdin.end();
}
