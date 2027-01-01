import { useState } from "react";
import type {
  BackupEntry,
  BackupResult,
  BackupVerifyReport,
  Course,
  PruneReport,
  SelfTestReport,
  SystemInfo,
} from "../lib/api";
import { formatBytes } from "../lib/format";
import { BackupExportPanel, DiagnosticsPanel, SyncSettingsPanel } from "./SelfTestPanel";
import { UsageCountersPanel } from "./UsageCounters";
import { UpdatePanel } from "./UpdatePanel";
import { SyncCenterPanel } from "./SyncCenterPanel";
import { DataTransferPanel } from "./DataTransferPanel";
import { RecycleBinPanel } from "./RecycleBinPanel";
import { PreferencesPanel } from "./PreferencesPanel";
import type { ReminderSettings } from "../lib/reminder";
import type { ThemeMode } from "../lib/theme";
import type { FontScale } from "../lib/fontScale";
import { XIcon } from "./Icons";

type SettingsGroupId = "sync" | "backup" | "data" | "preferences" | "diagnostics";

const GROUPS: { id: SettingsGroupId; label: string; hint: string }[] = [
  { id: "sync", label: "同步", hint: "局域网直连 · WebDAV · 冲突处理" },
  { id: "backup", label: "备份与导出", hint: "完整备份 · Markdown · 开放格式" },
  { id: "data", label: "数据与回收站", hint: "删掉的笔记、闪卡、摘录和文档" },
  { id: "preferences", label: "偏好", hint: "外观主题 · 字号 · 提醒 · 开发者视图" },
  { id: "diagnostics", label: "诊断", hint: "存储位置 · 读写自检 · 检查更新" },
];

interface SettingsModalProps {
  info: SystemInfo | null;
  report: SelfTestReport | null;
  testRunning: boolean;
  onRunSelfTest: () => Promise<void>;
  onClose: () => void;
  onBackupDatabase: () => Promise<BackupResult | null>;
  onListBackups: () => Promise<BackupEntry[]>;
  onRestoreBackup: (fileName: string) => Promise<void>;
  onVerifyBackup?: (fileName: string) => Promise<BackupVerifyReport>;
  onPruneBackups?: (keepN: number, dryRun: boolean) => Promise<PruneReport>;
  onExportMarkdown: () => Promise<void>;
  onExportSprintPack: () => Promise<void>;
  backingUp: boolean;
  exporting: boolean;
  onExportSync: () => Promise<void>;
  onImportSync: (file: File) => Promise<void>;
  syncing: boolean;
  onSyncCompleted: () => void | Promise<void>;
  platform?: string;
  autoSyncEnabled: boolean;
  onAutoSyncChange: (enabled: boolean) => void;
  autoSyncStatus: { state: "idle" | "syncing" | "ok" | "error"; text: string } | null;
  courses: Course[];
  selectedCourseId: string | null;
  onChanged: () => void | Promise<void>;
  onBackfillClipOcr?: () => Promise<string | null>;
  backfillingOcr?: boolean;
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  fontScale: FontScale;
  onFontScaleChange: (scale: FontScale) => void;
  reminder: ReminderSettings;
  onReminderChange: (settings: ReminderSettings) => void;
  /** v2.5.0 开发者视图（Developer 模式）本机开关。 */
  developerMode: boolean;
  onDeveloperModeChange: (enabled: boolean) => void;
  onReplayOnboarding: () => void;
  /** v2.5.0 P1：设置 → 偏好三选一卡片「连上电脑整理」跳转。 */
  onOpenConnectGuide?: () => void;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
}

export function SettingsModal({
  info,
  report,
  testRunning,
  onRunSelfTest,
  onClose,
  onBackupDatabase,
  onListBackups,
  onRestoreBackup,
  onVerifyBackup,
  onPruneBackups,
  onExportMarkdown,
  onExportSprintPack,
  backingUp,
  exporting,
  onExportSync,
  onImportSync,
  syncing,
  onSyncCompleted,
  platform,
  autoSyncEnabled,
  onAutoSyncChange,
  autoSyncStatus,
  courses,
  selectedCourseId,
  onChanged,
  onBackfillClipOcr,
  backfillingOcr = false,
  themeMode,
  onThemeModeChange,
  fontScale,
  onFontScaleChange,
  reminder,
  onReminderChange,
  developerMode,
  onDeveloperModeChange,
  onReplayOnboarding,
  onOpenConnectGuide,
  onToast,
}: SettingsModalProps) {
  const [active, setActive] = useState<SettingsGroupId>("sync");

  const panelClass = "space-y-3";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        data-testid="settings-modal"
        className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-ink-900/15 bg-paper-50 p-4 shadow-lift sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-ink-900">设置</h2>
            {info && (
              <p className="mt-0.5 truncate text-xs text-ink-400">
                {info.courseCount} 门课程 · {info.noteCount} 篇笔记 · 本地数据{" "}
                {formatBytes(info.dbSizeBytes)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost shrink-0 !px-2.5 !py-1.5 text-xs"
          >
            <XIcon className="h-4 w-4" />
            关闭
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
          <nav
            role="tablist"
            aria-label="设置分组"
            aria-orientation="vertical"
            className="mx-auto flex shrink-0 gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:w-48 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0"
          >
            {GROUPS.map((group) => {
              const selected = active === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  role="tab"
                  id={`settings-tab-${group.id}`}
                  aria-selected={selected}
                  aria-controls={`settings-panel-${group.id}`}
                  data-testid={`settings-tab-${group.id}`}
                  onClick={() => setActive(group.id)}
                  className={`flex shrink-0 flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-left transition lg:w-full ${
                    selected
                      ? "border-ink-900/15 bg-paper-50 text-ink-900 shadow-sm"
                      : "border-transparent text-ink-500 hover:bg-paper-50/60 hover:text-ink-800"
                  }`}
                >
                  <span className="text-label font-semibold leading-tight">{group.label}</span>
                  <span className="hidden text-meta leading-snug text-ink-400 lg:block">
                    {group.hint}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto pr-0.5">
            <div
              role="tabpanel"
              id="settings-panel-sync"
              aria-labelledby="settings-tab-sync"
              hidden={active !== "sync"}
              className={panelClass}
            >
              <SyncSettingsPanel
                onSyncCompleted={onSyncCompleted}
                platform={platform}
                autoSyncEnabled={autoSyncEnabled}
                onAutoSyncChange={onAutoSyncChange}
                autoSyncStatus={autoSyncStatus}
              />
              <SyncCenterPanel onChanged={onChanged} />
            </div>

            <div
              role="tabpanel"
              id="settings-panel-backup"
              aria-labelledby="settings-tab-backup"
              hidden={active !== "backup"}
              className={panelClass}
            >
              <BackupExportPanel
                onBackup={onBackupDatabase}
                onListBackups={onListBackups}
                onRestoreBackup={onRestoreBackup}
                onVerifyBackup={onVerifyBackup}
                onPruneBackups={onPruneBackups}
                onExportMarkdown={onExportMarkdown}
                onExportSprintPack={onExportSprintPack}
                onExportSync={onExportSync}
                onImportSync={onImportSync}
                backingUp={backingUp}
                restoring={false}
                exporting={exporting}
                syncing={syncing}
                platform={platform}
              />
              <DataTransferPanel
                courses={courses}
                selectedCourseId={selectedCourseId}
                onChanged={onChanged}
              />
            </div>

            <div
              role="tabpanel"
              id="settings-panel-data"
              aria-labelledby="settings-tab-data"
              hidden={active !== "data"}
              className={panelClass}
            >
              <RecycleBinPanel onChanged={onChanged} />
            </div>

            <div
              role="tabpanel"
              id="settings-panel-preferences"
              aria-labelledby="settings-tab-preferences"
              hidden={active !== "preferences"}
              className={panelClass}
            >
              <PreferencesPanel
                themeMode={themeMode}
                onThemeModeChange={onThemeModeChange}
                fontScale={fontScale}
                onFontScaleChange={onFontScaleChange}
                reminder={reminder}
                onReminderChange={onReminderChange}
                developerMode={developerMode}
                onDeveloperModeChange={onDeveloperModeChange}
                onReplayOnboarding={onReplayOnboarding}
                onOpenConnectGuide={onOpenConnectGuide}
                onToast={onToast}
              />
            </div>

            <div
              role="tabpanel"
              id="settings-panel-diagnostics"
              aria-labelledby="settings-tab-diagnostics"
              hidden={active !== "diagnostics"}
              className={panelClass}
            >
              <DiagnosticsPanel
                report={report}
                running={testRunning}
                onRun={onRunSelfTest}
                dbPath={info?.dbPath}
                onBackfillClipOcr={onBackfillClipOcr}
                backfillingOcr={backfillingOcr}
              />
              <UsageCountersPanel />
              <UpdatePanel currentVersion={info?.appVersion ?? ""} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
