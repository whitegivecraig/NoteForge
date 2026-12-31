// v2.5.0 对外传播与首次印象叙事反转：README / Release 模板 / 新手引导 / 演示脚本同口径用例。
import { pureEnv } from "./env.mjs";

const { assert, check, readFileSync, existsSync, ONBOARDING_STEPS } = pureEnv;

const PITCH = "手机一拍，0 API 费变成带原题跳链的本地错题本 + FSRS 复习闪卡";
const TECH_RE = /Harness|MCP|worker_id|租约|stdio|WebSocket|JSON-RPC/;

check("v2.5.0 叙事反转：新手引导首步 30 秒先讲拍题 → 错题 + 原题跳链 + FSRS 闪卡，全程不出现底层技术词", () => {
  const first = ONBOARDING_STEPS[0];
  assert.equal(ONBOARDING_STEPS.length, 4);
  assert.ok(first.title.includes("30 秒"), "首步标题应点明 30 秒");
  const firstText = `${first.title} ${first.body} ${first.tips.join(" ")}`;
  for (const kw of ["拍", "错题", "原题跳链", "FSRS", "闪卡", "0 API 费", "电脑整理"]) {
    assert.ok(firstText.includes(kw), `首步缺少关键词：${kw}`);
  }
  const all = ONBOARDING_STEPS.map((s) => `${s.title} ${s.body} ${s.tips.join(" ")}`).join("\n");
  assert.ok(all.includes("手机一拍"), "整体口径应包含「手机一拍」");
  assert.ok(!TECH_RE.test(all), "新手引导默认文案不应出现底层技术词");
  assert.ok(!/离线 OCR|OCR/.test(all), "OCR 应后置到进阶原理，不应出现在新手引导");
});

check("v2.5.0 叙事反转：README 首屏先 30 秒结果，MCP / 原理区后置", () => {
  const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
  const quick = readme.indexOf("## ⚡ 30 秒看懂");
  const deep = readme.indexOf("## 🧠 进阶原理（可选）");
  const download = readme.indexOf("## 🚀 下载与 3 分钟上手");
  assert.ok(quick > 0 && deep > 0 && download > 0, "README 缺少 30 秒 / 下载 / 进阶原理章节");
  assert.ok(quick < download && download < deep, "README 章节顺序应为 30 秒看懂 → 下载 → 进阶原理");
  assert.ok(readme.slice(0, deep).includes(PITCH), "README 首屏应使用统一 30 秒口径");
  const head = readme.slice(0, quick);
  assert.ok(head.includes(PITCH), "下载 / 预览区之前就应看到 30 秒口径");
  for (const kw of ["拍一道题", "原题跳链", "FSRS", "0 API 费"]) {
    assert.ok(readme.slice(quick, deep).includes(kw), `30 秒看懂区缺少：${kw}`);
  }
  assert.ok(!TECH_RE.test(readme.slice(0, deep)), "进阶原理区之前不应出现 MCP / Harness 等底层词");
  assert.ok(readme.slice(deep).includes("MCP") && readme.slice(deep).includes("stdio"), "进阶原理区应保留 MCP 接入说明");
});

check("v2.5.0 叙事反转：Release 模板与 B 站 / 群聊演示脚本同口径且技术词后置", () => {
  const templatePath = new URL("../../.github/RELEASE_TEMPLATE.md", import.meta.url);
  const demoPath = new URL("../../docs/demo-script-v2.5.md", import.meta.url);
  assert.ok(existsSync(templatePath), "缺少 .github/RELEASE_TEMPLATE.md");
  assert.ok(existsSync(demoPath), "缺少 docs/demo-script-v2.5.md");
  const template = readFileSync(templatePath, "utf8");
  const demo = readFileSync(demoPath, "utf8");
  for (const [name, text] of [["RELEASE_TEMPLATE", template], ["demo-script", demo]]) {
    assert.ok(text.includes(PITCH), `${name} 应使用统一 30 秒口径`);
    assert.ok(text.includes("30 秒"), `${name} 应包含 30 秒脚本`);
  }
  const tQuick = template.indexOf("## ⚡ 30 秒看懂");
  const tDeep = template.indexOf("## 🧠 进阶原理（可选）");
  assert.ok(tQuick > 0 && tDeep > tQuick, "Release 模板应把进阶原理放在 30 秒看懂之后");
  assert.ok(!TECH_RE.test(template.slice(0, tDeep)), "Release 模板前两段不应出现 MCP / Harness 技术词");
  assert.ok(demo.indexOf("## 30 秒主片") > 0 && demo.indexOf("## B 站简介") > demo.indexOf("## 30 秒主片"), "演示脚本应先给 30 秒主片，再给简介 / 进阶原理区");
});
