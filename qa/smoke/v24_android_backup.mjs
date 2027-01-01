// v2.4.x #2：Android 完整备份经系统文件选择器（SAF）从文件夹 / zip 导入、导出到 .zip。
// 用注入的 window.NoteForgeNative 假桥 + 模拟平台 android，验证：
// 1) 「从文件夹恢复…」「从压缩包恢复…」按钮仅在 Android 原生桥可用时出现；
// 2) 选文件夹 / zip 后备份进入本地备份列表、自动校验并进入「确认覆盖恢复」；
// 3) 列表行「导出到…」与「导出完整备份到…」（先创建新备份再导出）都调用原生导出并给出提示；
// 4) 确认恢复调用 restore_backup 后关闭备份列表并弹出成功 toast。

const FOLDER_BUNDLE = "noteforge-backup-2026-12-31T05-25-25-389Z";
const ZIP_BUNDLE = "noteforge-backup-2027-01-01T04-00-00-000Z";
const FRESH_BUNDLE = "noteforge-backup-2027-01-01T05-00-00-000Z";

export async function runV24AndroidBackupSmoke({ cdp, url, sleep, evaluate, waitFor, check }) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 768, height: 1024, deviceScaleFactor: 1, mobile: true });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await evaluate(`(() => {
    localStorage.setItem("noteforge:qa-platform", "android");
    window.__qaExportCalls = [];
  })()`);
  await cdp.send("Page.navigate", { url });
  await waitFor(`document.querySelector('[data-testid="home-page"]')`, "android backup: home ready");

  // 注入原生桥（App 渲染 BackupExportPanel 时读取 window.NoteForgeNative）
  await evaluate(`(() => {
    const bundleOf = (fileName, createdAt) => ({
      fileName,
      path: "/mock/backups/" + fileName,
      kind: "bundle",
      bytes: 1234567,
      createdAt,
      schemaVersion: 16,
      attachmentCount: 2,
      clipCount: 1,
      inkCount: 0,
    });
    window.NoteForgeNative = {
      pickBackupFolder(requestId) {
        const b = bundleOf("${FOLDER_BUNDLE}", "2026-12-31T05:25:25.389Z");
        if (!window.__qaState.backups.some((x) => x.fileName === b.fileName)) window.__qaState.backups.unshift(b);
        setTimeout(() => window.__onNativeBackupPicked && window.__onNativeBackupPicked(requestId, JSON.stringify({ ok: true, fileName: b.fileName })), 30);
      },
      pickBackupArchive(requestId) {
        const b = bundleOf("${ZIP_BUNDLE}", "2027-01-01T04:00:00.000Z");
        if (!window.__qaState.backups.some((x) => x.fileName === b.fileName)) window.__qaState.backups.unshift(b);
        setTimeout(() => window.__onNativeBackupPicked && window.__onNativeBackupPicked(requestId, JSON.stringify({ ok: true, fileName: b.fileName })), 30);
      },
      exportBackupArchive(requestId, fileName) {
        window.__qaExportCalls = (window.__qaExportCalls || []).concat([fileName]);
        setTimeout(() => window.__onNativeFileSaved && window.__onNativeFileSaved(requestId, JSON.stringify({ ok: true, filename: fileName + ".zip" })), 30);
      },
    };
  })()`);

  // 打开 设置 → 备份与导出
  await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="topbar-more-menu"]')`, "android backup: more menu open");
  await evaluate(`document.querySelector('[data-testid="topbar-more-menu"] button[aria-label="设置"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="settings-modal"]')`, "android backup: settings opened");
  await evaluate(`document.querySelector('[data-testid="settings-tab-backup"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="android-backup-transfer"]')`, "android backup: transfer panel visible");

  const panel = await evaluate(`(() => {
    const el = document.querySelector('[data-testid="android-backup-transfer"]');
    return {
      text: (el?.innerText || "").replace(/\\s+/g, " ").trim(),
      hasFolder: Boolean(el?.querySelector('[data-testid="backup-import-folder"]')),
      hasZip: Boolean(el?.querySelector('[data-testid="backup-import-zip"]')),
      hasExportFresh: Boolean(el?.querySelector('[data-testid="backup-export-fresh"]')),
    };
  })()`);
  check(
    "v2.4.x #2 Android 备份区：原生桥可用时出现「从文件夹恢复… / 从压缩包恢复… / 导出完整备份到…」三个入口并说明私有目录",
    panel.hasFolder && panel.hasZip && panel.hasExportFresh
      && panel.text.includes("应用私有目录") && panel.text.includes("noteforge-backup-*"),
    JSON.stringify(panel),
  );

  // 1) 从文件夹恢复
  await evaluate(`document.querySelector('[data-testid="backup-import-folder"]')?.click()`);
  await waitFor(
    `document.querySelector('[data-testid="backup-confirm-${FOLDER_BUNDLE}"]')`,
    "android backup: folder bundle listed with confirm button",
  );
  const afterFolder = await evaluate(`(() => {
    const notice = document.querySelector('[data-testid="backup-transfer-notice"]')?.innerText || "";
    const list = document.querySelector('[data-testid="backup-list"]')?.innerText || "";
    const row = document.querySelector('[data-testid="backup-confirm-${FOLDER_BUNDLE}"]')?.closest("li,div");
    return {
      notice,
      listHasImported: list.includes("${FOLDER_BUNDLE}"),
      confirmVisible: Boolean(document.querySelector('[data-testid="backup-confirm-${FOLDER_BUNDLE}"]')),
      verifyCalled: (window.__qaCalls || []).includes("verify_backup"),
      rowText: (row?.innerText || "").replace(/\\s+/g, " ").slice(0, 160),
    };
  })()`);
  check(
    "v2.4.x #2 Android「从文件夹恢复…」：导入的 noteforge-backup-* 备份自动刷新进本地备份列表、触发校验并进入「确认覆盖恢复」",
    afterFolder.listHasImported && afterFolder.confirmVisible
      && afterFolder.notice.includes("已把备份") && afterFolder.notice.includes("确认覆盖恢复")
      && afterFolder.verifyCalled,
    JSON.stringify(afterFolder),
  );

  // 2) 从压缩包恢复
  await evaluate(`document.querySelector('[data-testid="backup-import-zip"]')?.click()`);
  await waitFor(
    `document.querySelector('[data-testid="backup-confirm-${ZIP_BUNDLE}"]')`,
    "android backup: zip bundle listed with confirm button",
  );
  const afterZip = await evaluate(`(() => ({
    listText: (document.querySelector('[data-testid="backup-list"]')?.innerText || ""),
    notice: (document.querySelector('[data-testid="backup-transfer-notice"]')?.innerText || "").replace(/\\s+/g, " "),
    folderConfirmGone: !document.querySelector('[data-testid="backup-confirm-${FOLDER_BUNDLE}"]'),
  }))()`);
  check(
    "v2.4.x #2 Android「从压缩包恢复…」：解压导入后的备份进入列表并切换为待确认恢复项",
    afterZip.listText.includes(ZIP_BUNDLE) && afterZip.listText.includes(FOLDER_BUNDLE)
      && afterZip.notice.includes(ZIP_BUNDLE) && afterZip.folderConfirmGone,
    JSON.stringify(afterZip),
  );

  // 3) 列表行「导出到…」
  await evaluate(`document.querySelector('[data-testid="backup-export-${FOLDER_BUNDLE}"]')?.click()`);
  await waitFor(
    `(window.__qaExportCalls || []).includes("${FOLDER_BUNDLE}") && (document.querySelector('[data-testid="backup-transfer-notice"]')?.innerText || "").includes("已导出到")`,
    "android backup: row export completed",
  );
  const afterRowExport = await evaluate(`(() => ({
    notice: (document.querySelector('[data-testid="backup-transfer-notice"]')?.innerText || "").replace(/\\s+/g, " "),
    calls: (window.__qaExportCalls || []).slice(),
  }))()`);
  check(
    "v2.4.x #2 Android 备份行「导出到…」：调用原生 exportBackupArchive 并在面板提示已导出 .zip",
    afterRowExport.calls.length === 1 && afterRowExport.calls[0] === FOLDER_BUNDLE
      && afterRowExport.notice.includes(`${FOLDER_BUNDLE}.zip`),
    JSON.stringify(afterRowExport),
  );

  // 4) 顶部「导出完整备份到…」：先创建新备份，再导出刚创建的备份
  await evaluate(`document.querySelector('[data-testid="backup-export-fresh"]')?.click()`);
  await waitFor(
    `(window.__qaExportCalls || []).includes("${FRESH_BUNDLE}") && (document.querySelector('[data-testid="backup-transfer-notice"]')?.innerText || "").includes("${FRESH_BUNDLE}.zip")`,
    "android backup: fresh backup export completed",
  );
  const afterFreshExport = await evaluate(`(() => ({
    notice: (document.querySelector('[data-testid="backup-transfer-notice"]')?.innerText || "").replace(/\\s+/g, " "),
    calls: (window.__qaExportCalls || []).slice(),
    calledBackup: (window.__qaCalls || []).includes("backup_database"),
    listHasFresh: (document.querySelector('[data-testid="backup-list"]')?.innerText || "").includes("${FRESH_BUNDLE}"),
  }))()`);
  check(
    "v2.4.x #2 Android「导出完整备份到…」：先 backup_database 创建新备份并刷新列表，再导出刚生成的 noteforge-backup-*.zip",
    afterFreshExport.calledBackup && afterFreshExport.listHasFresh
      && afterFreshExport.calls.length === 2 && afterFreshExport.calls[1] === FRESH_BUNDLE
      && afterFreshExport.notice.includes(`${FRESH_BUNDLE}.zip`),
    JSON.stringify(afterFreshExport),
  );

  // 5) 确认覆盖恢复（导入的 zip 备份）
  await evaluate(`document.querySelector('[data-testid="backup-confirm-${ZIP_BUNDLE}"]')?.click()`);
  await waitFor(
    `(window.__qaCalls || []).includes("restore_backup") && !document.querySelector('[data-testid="backup-list"]')`,
    "android backup: restore executed and list closed",
  );
  const afterRestore = await evaluate(`(() => ({
    restoreArgs: (window.__qaCalls || []).includes("restore_backup"),
    toast: (document.body.innerText || "").includes("已从 ${ZIP_BUNDLE} 恢复"),
    panelStillVisible: Boolean(document.querySelector('[data-testid="android-backup-transfer"]')),
    noticeCleared: !document.querySelector('[data-testid="backup-transfer-notice"]'),
  }))()`);
  check(
    "v2.4.x #2 Android 导入备份「确认覆盖恢复」：调用 restore_backup、弹出恢复成功 toast 并收起备份列表 / 清空提示",
    afterRestore.restoreArgs && afterRestore.toast && afterRestore.panelStillVisible && afterRestore.noticeCleared,
    JSON.stringify(afterRestore),
  );

  // 清理：关闭设置、移除假桥与平台模拟
  await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, "android backup: settings closed");
  await evaluate(`(() => {
    delete window.NoteForgeNative;
    localStorage.removeItem("noteforge:qa-platform");
  })()`);
  await sleep(120);
}
