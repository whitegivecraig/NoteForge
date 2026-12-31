// Pure checks for the backdrop-filter capability probe (SG visual fallback).
import assert from "node:assert/strict";
import {
  BACKDROP_BLUR_CLASS,
  isVersionAtLeast,
  normalizeBackdropBlurOverride,
  parseVersionTuple,
  resolveBackdropBlurMode,
} from "../../src/lib/visualEffects.ts";

export async function runVisualEffects() {
  // 实机 UA：WebKitGTK / Tauri 窗口
  const linuxTauri = {
    override: null,
    userAgent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
    cssSupportsBackdropFilter: true,
    isTauriRuntime: true,
  };
  // 拿不到引擎版本时保守兜底（首帧就是这条路径）
  assert.equal(resolveBackdropBlurMode(linuxTauri), "off", "无版本号时 Linux Tauri 必须保守兜底");

  // 版本号来自 Rust（UA 里没有）：2.52 是真正能糊的分界线
  const withVersion = (webkitVersion) => resolveBackdropBlurMode({ ...linuxTauri, webkitVersion });
  assert.equal(withVersion("2.50.4"), "off", "Ubuntu 22.04 的 2.50.4 实测不糊，必须兜底");
  assert.equal(withVersion("2.44.0"), "off", "2.44 更老，同样兜底");
  assert.equal(withVersion("2.51.9"), "off", "2.52 之前的最后一个小版本仍兜底");
  assert.equal(withVersion("2.52.0"), "on", "2.52.0 起真正合成毛玻璃");
  assert.equal(withVersion("2.52.6"), "on", "Ubuntu 26.04 / WSLg 实机 2.52.6 实测能糊");
  assert.equal(withVersion("2.100.0"), "on", "更高版本同样保留真毛玻璃");
  assert.equal(withVersion("2.52"), "on", "两段式版本号也能解析");
  assert.equal(withVersion("nonsense"), "off", "解析不出就退回保守兜底");
  assert.equal(withVersion(null), "off");

  // 非 Tauri 的 Linux WebKitGTK（例如开发时直接用浏览器跑 vite）按引擎版本判断
  assert.equal(
    resolveBackdropBlurMode({ ...linuxTauri, isTauriRuntime: false, webkitVersion: "2.50.4" }),
    "off",
  );

  // Linux 上的 Chromium/Electron 真的能糊，不能误降级（不依赖版本号）
  assert.equal(
    resolveBackdropBlurMode({
      ...linuxTauri,
      isTauriRuntime: false,
      userAgent:
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
    }),
    "on",
  );

  // Windows WebView2 / macOS / Android 保持真实毛玻璃
  for (const ua of [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36 Edg/146.0.0.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36",
  ]) {
    assert.equal(resolveBackdropBlurMode({ ...linuxTauri, isTauriRuntime: true, userAgent: ua }), "on");
  }

  // 引擎自报不支持时直接兜底
  assert.equal(resolveBackdropBlurMode({ ...linuxTauri, cssSupportsBackdropFilter: false }), "off");

  // 调试覆盖优先于一切探测
  assert.equal(resolveBackdropBlurMode({ ...linuxTauri, override: "on" }), "on");
  assert.equal(resolveBackdropBlurMode({ ...linuxTauri, override: "on", webkitVersion: "2.50.4" }), "on");
  assert.equal(
    resolveBackdropBlurMode({ ...linuxTauri, override: "off", webkitVersion: "2.52.6" }),
    "off",
  );
  assert.equal(
    resolveBackdropBlurMode({ ...linuxTauri, override: "off", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", isTauriRuntime: true }),
    "off",
  );
  assert.equal(normalizeBackdropBlurOverride("off"), "off");
  assert.equal(normalizeBackdropBlurOverride("garbage"), null);
  assert.equal(normalizeBackdropBlurOverride(null), null);
  assert.equal(BACKDROP_BLUR_CLASS, "nf-no-backdrop");

  // 版本比较本身
  assert.deepEqual(parseVersionTuple("2.52.6"), [2, 52, 6]);
  assert.deepEqual(parseVersionTuple("2.52"), [2, 52, 0]);
  assert.equal(parseVersionTuple(""), null);
  assert.equal(isVersionAtLeast("2.52.6", "2.52.0"), true);
  assert.equal(isVersionAtLeast("2.50.4", "2.52.0"), false);
  assert.equal(isVersionAtLeast("3.0.0", "2.52.0"), true);
  assert.equal(isVersionAtLeast("garbage", "2.52.0"), false);

  console.log("visualEffects: backdrop-blur probe ok");
}
