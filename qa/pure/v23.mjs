// v2.3.0 手机版（同源 APK 口袋精简模式）纯函数用例：
// B1 仅文字同步回执文案 / B2 isPhoneLayout 与底部单手 Tab 高亮映射 / B3 拍题标题、题面与投递回执。
import { pureEnv } from "./env.mjs";

const {
  assert,
  check,
  PHONE_LAYOUT_MAX_WIDTH,
  isPhoneLayout,
  phoneTabActive,
  describeLanSyncDocs,
  buildQuestionTaskTitle,
  buildQuestionMarkdown,
  describeQuestionDelivery,
} = pureEnv;

export function runV23() {
  check("v2.3.0 B1 仅文字同步回执：关闭附件同步时明确写出跳过的附件本数与开启入口", () => {
    const text = describeLanSyncDocs({ uploadedDocs: 0, downloadedDocs: 0, skippedDocs: 5 }, false);
    assert.match(text, /仅同步文字/);
    assert.match(text, /跳过书籍\/附件 5 本/);
    assert.match(text, /同步 PDF \/ 图片附件/);
    assert.match(describeLanSyncDocs({}, false), /跳过书籍\/附件 0 本/);
  });
  check("v2.3.0 B1 附件同步开启时沿用「上传 / 下载」计数文案", () => {
    assert.equal(
      describeLanSyncDocs({ uploadedDocs: 2, downloadedDocs: 3, skippedDocs: 9 }, true),
      "书籍/附件 上传 2 / 下载 3",
    );
    assert.equal(describeLanSyncDocs({}, true), "书籍/附件 上传 0 / 下载 0");
  });

  check("v2.3.0 B2 isPhoneLayout：< 640 仅手机，640 及以上平板 / 桌面不受影响", () => {
    assert.equal(PHONE_LAYOUT_MAX_WIDTH, 640);
    assert.equal(isPhoneLayout(390), true);
    assert.equal(isPhoneLayout(639), true);
    assert.equal(isPhoneLayout(640), false);
    assert.equal(isPhoneLayout(768), false);
    assert.equal(isPhoneLayout(826), false);
    assert.equal(isPhoneLayout(1238), false);
    assert.equal(isPhoneLayout(1440), false);
    assert.equal(isPhoneLayout(0), false);
  });
  check("v2.3.0 B2 底部单手 Tab 高亮：今日 / 复习 / 单词 / 拍题 / 我的，课程深页不高亮主 Tab", () => {
    assert.equal(phoneTabActive({ viewMode: "home", activeTab: "notes" }), "today");
    assert.equal(phoneTabActive({ viewMode: "course", activeTab: "flashcards" }), "review");
    assert.equal(phoneTabActive({ viewMode: "course", activeTab: "notes" }), null);
    assert.equal(phoneTabActive({ viewMode: "course", activeTab: "documents" }), null);
    assert.equal(phoneTabActive({ viewMode: "course", activeTab: "ai" }), null);
    assert.equal(phoneTabActive({ viewMode: "vocab", activeTab: "notes" }), "vocab");
    assert.equal(phoneTabActive({ viewMode: "web", activeTab: "notes" }), null);
    assert.equal(phoneTabActive({ viewMode: "home", activeTab: "notes", captureOpen: true }), "capture");
    assert.equal(phoneTabActive({ viewMode: "home", activeTab: "notes", toolsOpen: true }), "me");
    assert.equal(
      phoneTabActive({ viewMode: "course", activeTab: "flashcards", captureOpen: true, toolsOpen: true }),
      "capture",
    );
  });

  check("v2.3.0 B3 拍题任务标题固定为「拍题 · MM-DD HH:mm」", () => {
    assert.equal(buildQuestionTaskTitle(new Date(2026, 11, 31, 9, 5)), "拍题 · 12-31 09:05");
    assert.equal(buildQuestionTaskTitle(new Date(2026, 0, 2, 23, 59)), "拍题 · 01-02 23:59");
  });
  check("v2.3.0 B3 题面文字：裁剪首尾空白、最长 4000 字、OCR 为空时给 Harness 兜底说明", () => {
    assert.equal(buildQuestionMarkdown("  求极限 lim x→0 sinx/x  "), "求极限 lim x→0 sinx/x");
    assert.equal(buildQuestionMarkdown("   "), "（图片拍题：离线 OCR 未识别到文字，请看任务截图里的题目。）");
    assert.equal(buildQuestionMarkdown("x".repeat(5000)).length, 4000);
  });
  check("v2.3.0 B3 投递回执：默认学习模式白话（已发给电脑 / 暂存在本机）；Developer 模式保留直投 MCP 原文", () => {
    const ok = describeQuestionDelivery({ ok: true, message: "局域网同步完成：仅同步文字（本次跳过书籍/附件 3 本）" });
    assert.equal(ok.ok, true);
    assert.equal(ok.text, "已发给电脑，整理好后会把笔记和闪卡写回知枢");
    const noChannel = describeQuestionDelivery({ ok: false, message: "未配置同步通道" });
    assert.equal(noChannel.ok, false);
    assert.equal(noChannel.text, "电脑暂未连接，题目已暂存在本机，连上电脑后会自动整理");
    const failed = describeQuestionDelivery({ ok: false, message: "网络超时" });
    assert.equal(failed.ok, false);
    assert.equal(failed.text, "电脑暂时连不上，题目已暂存在本机，稍后会自动重试");

    const devOk = describeQuestionDelivery({ ok: true, message: "局域网同步完成" }, true);
    assert.equal(devOk.ok, true);
    assert.equal(devOk.text, "已直投云端 MCP 队列：局域网同步完成");
    const devNoChannel = describeQuestionDelivery({ ok: false, message: "未配置同步通道" }, true);
    assert.equal(devNoChannel.ok, false);
    assert.match(devNoChannel.text, /已加入待整理队列；还没有配置云端 \/ 局域网同步 Hub，配置后会自动投递/);
    const devFailed = describeQuestionDelivery({ ok: false, message: "网络超时" }, true);
    assert.equal(devFailed.ok, false);
    assert.match(devFailed.text, /已加入待整理队列，但暂未投递成功（网络超时）；稍后自动同步会重试/);
  });
}
