// v2.5.0 NF-037：局域网配对二维码与「连不上？一键自检」纯函数用例。
import { pureEnv } from "./env.mjs";

const {
  assert,
  check,
  buildLanQrPayload,
  chooseQrVersion,
  encodeQrMatrix,
  qrSvgPath,
  diagnoseLanPairing,
} = pureEnv;

check("v2.5.0 NF-037 局域网配对二维码：payload 含地址与 6 位配对码，版本自适应 1–10", () => {
  const payload = buildLanQrPayload("http://192.168.1.20:8765", "482913");
  assert.equal(payload, "noteforge://lan?u=192.168.1.20%3A8765&c=482913");
  assert.equal(chooseQrVersion(payload), 4);
  assert.equal(chooseQrVersion("abc"), 1);
  assert.ok(chooseQrVersion("x".repeat(150)) >= 7, "长文本应升到 v7+ 以放置版本信息");
  assert.throws(() => chooseQrVersion("x".repeat(400)), /too long/);
});

check("v2.5.0 NF-037 二维码矩阵结构：定位图案 / 时序线 / 暗模块 / 两份格式信息一致且为 M mask0", () => {
  const payload = buildLanQrPayload("http://192.168.1.20:8765", "482913");
  const m = encodeQrMatrix(payload, 0);
  const size = m.length;
  assert.equal(size, 33);
  for (const [left, top] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    assert.equal(m[top][left], true, "finder 外角应为深色");
    assert.equal(m[top + 3][left + 3], true, "finder 中心应为深色");
    assert.equal(m[top + 1][left + 1], false, "finder 内圈应为浅色");
  }
  assert.equal(m[6][8], true);
  assert.equal(m[6][9], false);
  assert.equal(m[size - 8][8], true, "暗模块固定为深色");
  const pick = (x, y) => (m[y][x] ? 1 : 0);
  let fmt1 = 0;
  for (let i = 0; i <= 5; i += 1) fmt1 |= pick(8, i) << i;
  fmt1 |= pick(8, 7) << 6;
  fmt1 |= pick(8, 8) << 7;
  fmt1 |= pick(7, 8) << 8;
  for (let i = 9; i < 15; i += 1) fmt1 |= pick(14 - i, 8) << i;
  let fmt2 = 0;
  for (let i = 0; i < 8; i += 1) fmt2 |= pick(size - 1 - i, 8) << i;
  for (let i = 8; i < 15; i += 1) fmt2 |= pick(8, size - 15 + i) << i;
  assert.equal(fmt1, fmt2, "两份格式信息应完全一致");
  assert.equal(fmt1, 0x5412, "纠错等级 M + mask 0 的格式位应为 0x5412");
  const path = qrSvgPath(payload, 0);
  assert.equal(path.size, 33);
  assert.ok(path.path.includes("M") && path.path.endsWith("z"));
  const darkCount = m.flat().filter(Boolean).length;
  assert.equal((path.path.match(/z/g) ?? []).length, darkCount, "SVG path 深色模块数应与矩阵一致");
});

check("v2.5.0 NF-037 局域网一键自检：桌面端 / 平板端逐项给出白话结论与下一步", () => {
  const deskOk = diagnoseLanPairing({
    side: "desktop",
    running: true,
    urls: ["http://192.168.1.20:8765"],
    port: 8765,
    pairingCode: "482913",
  });
  assert.equal(deskOk.ok, true);
  assert.equal(deskOk.steps.length, 4);
  assert.ok(deskOk.summary.includes("自检通过"));
  assert.ok(deskOk.steps.find((s) => s.id === "lan-address").detail.includes("http://192.168.1.20:8765"));
  const deskOff = diagnoseLanPairing({ side: "desktop", running: false, urls: [], port: 8765, pairingCode: null });
  assert.equal(deskOff.ok, false);
  assert.equal(deskOff.steps.find((s) => s.id === "running").ok, false);
  assert.ok(deskOff.summary.includes("局域网同步未开启"));
  const deskLoop = diagnoseLanPairing({
    side: "desktop",
    running: true,
    urls: ["http://127.0.0.1:8765"],
    port: 8765,
    pairingCode: "123456",
  });
  assert.equal(deskLoop.steps.find((s) => s.id === "lan-address").ok, false, "只有回环地址应判失败");
  const mobileOk = diagnoseLanPairing({
    side: "mobile",
    clientUrl: "http://192.168.1.20:8765",
    hasClientCode: true,
  });
  assert.equal(mobileOk.ok, true);
  const mobileLocalhost = diagnoseLanPairing({
    side: "mobile",
    clientUrl: "http://127.0.0.1:8765",
    hasClientCode: false,
  });
  assert.equal(mobileLocalhost.ok, false);
  assert.equal(mobileLocalhost.steps.find((s) => s.id === "url").ok, false);
  assert.equal(mobileLocalhost.steps.find((s) => s.id === "pairing-code").ok, false);
  assert.ok(mobileLocalhost.steps.find((s) => s.id === "url").detail.includes("不能填 127.0.0.1"));
});
