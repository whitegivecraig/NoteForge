import type { SystemInfo } from "../lib/api";
import { DatabaseIcon, LayersIcon, SearchIcon, ShieldCheckIcon } from "./Icons";

interface HeroProps {
  info: SystemInfo | null;
}

const FEATURES = [
  {
    icon: DatabaseIcon,
    title: "WAL 模式",
    detail: "读写并发更稳，异常退出可恢复",
  },
  {
    icon: SearchIcon,
    title: "FTS5 索引",
    detail: "trigram 分词，中文检索开箱即用",
  },
  {
    icon: ShieldCheckIcon,
    title: "外键约束",
    detail: "级联 / 置空规则在数据库层兜底",
  },
  {
    icon: LayersIcon,
    title: "软删除字段",
    detail: "updated_at + deleted_at 为增量同步留痕",
  },
];

export function Hero({ info }: HeroProps) {
  return (
    <section className="relative overflow-hidden rounded-[28px] border border-ink-900/20 bg-ink-900 text-paper-50 shadow-lift">
      {/* Decorative background: warm forge glow + blueprint grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(60% 90% at 92% 0%, rgba(242,179,76,0.26), transparent 62%), radial-gradient(50% 80% at 0% 100%, rgba(61,93,130,0.55), transparent 65%)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.16]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.35) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.35) 1px, transparent 1px)",
          backgroundSize: "44px 44px",
          maskImage: "linear-gradient(120deg, transparent 20%, black 100%)",
          WebkitMaskImage: "linear-gradient(120deg, transparent 20%, black 100%)",
        }}
      />

      <div className="relative grid gap-7 px-5 py-7 sm:px-8 sm:py-9 lg:grid-cols-[1.3fr_1fr] lg:items-center lg:gap-10">
        <div>
          <p className="flex items-center gap-2 text-meta font-bold uppercase tracking-[0.22em] text-amber-400">
            <span className="h-px w-6 bg-amber-400/70" />
            Phase 1 · Foundation
          </p>
          <h1 className="mt-3 font-display text-[2rem] font-bold leading-[1.15] tracking-tight sm:text-[2.5rem] lg:text-[2.85rem]">
            本地数据底座，
            <span className="text-amber-400">已就位。</span>
          </h1>
          <p className="mt-4 max-w-xl text-sm leading-relaxed text-ink-100/85 sm:text-lead">
            这是 NoteForge 知枢的第一块基石：一套跨 Windows、macOS、Linux 与 Android
            的本地优先数据层。课程、文档、摘录、批注、笔记、闪卡与 AI
            对话，都将落在这套可迁移、可检索、可增量同步的 SQLite 结构上。
          </p>

          <div className="mt-5 flex flex-wrap gap-2">
            {[
              `Tauri ${info?.appVersion ? `v${info.appVersion}` : "2.x"}`,
              `Schema v${info?.schemaVersion ?? 1}`,
              "SQLite WAL",
              "FTS5 trigram",
              `${info?.tableCount ?? 14} 张业务表`,
            ].map((badge) => (
              <span
                key={badge}
                className="rounded-full border border-white/15 bg-paper-50/[0.06] px-3 py-1.5 text-meta font-medium text-ink-100/90"
              >
                {badge}
              </span>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {FEATURES.map((feature) => {
            const Icon = feature.icon;
            return (
              <div
                key={feature.title}
                className="rounded-2xl border border-white/10 bg-paper-50/[0.06] p-3.5 backdrop-blur-sm sm:p-4"
              >
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-amber-400/[0.16] text-amber-400">
                  <Icon className="h-4 w-4" />
                </span>
                <p className="mt-3 text-sm font-semibold text-paper-50">{feature.title}</p>
                <p className="mt-1 text-meta leading-relaxed text-ink-100/70">
                  {feature.detail}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
