import { collect } from "./files.mjs";
const wanted = process.argv[2];
if (!/^audit-[a-f0-9]{10}\.(docx|pdf)$/.test(wanted))
  throw Error("请指定本次任务的文件名");
console.log(await collect({ wanted, before: new Set() }));
