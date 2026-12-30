// v1.2 单词本练习台：速刷 / 例句挖空 / 拼写默写三种模式共用一条 FSRS 队列。
// 数据层全部复用 `src/lib/vocab.ts`（词条解析、挖空、判题）+ `src/lib/spellDiff.ts`（逐字差异），
// 朗读走 `src/components/SpeakButton.tsx`（离线 TTS）。
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { Flashcard } from "../lib/api";
import { diffSpellingLetters, type SpellingDiff } from "../lib/spellDiff";
import {
  buildVocabCloze,
  buildVocabQueue,
  checkSpelling,
  isVocabDueNow,
  parseVocabCard,
  spellingHint,
} from "../lib/vocab";
import { speakText, stopSpeaking } from "../lib/tts";
import { BookOpenIcon, CheckIcon, ClockIcon, RefreshIcon, SpeakerIcon } from "./Icons";
import { SpeakButton } from "./SpeakButton";

type PracticeMode = "speed" | "cloze" | "spell";

const MODE_STORAGE_KEY = "noteforge:vocab-practice-mode";
const AUTO_SPEAK_STORAGE_KEY = "noteforge:vocab-auto-speak";

const MODES: Array<{ id: PracticeMode; label: string; hint: string }> = [
  {
    id: "speed",
    label: "速刷",
    hint: "先看单词回忆释义，点开自评「不认识 / 模糊 / 认识」，适合一次过几十个词。",
  },
  {
    id: "cloze",
    label: "例句挖空",
    hint: "原句里的目标词被挖空（保留首字母与长度），靠语境猜词，练「读得出」。",
  },
  {
    id: "spell",
    label: "拼写默写",
    hint: "看释义和语境默写单词，回车判题；写错会逐字标出多写 / 漏写 / 写错的位置。",
  },
];

function readMode(): PracticeMode {
  try {
    const raw = localStorage.getItem(MODE_STORAGE_KEY);
    return raw === "cloze" || raw === "spell" ? raw : "speed";
  } catch {
    return "speed";
  }
}

function saveMode(mode: PracticeMode) {
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // 受限 WebView 里 localStorage 可能不可写，内存态继续生效。
  }
}

function readAutoSpeak(): boolean {
  try {
    return localStorage.getItem(AUTO_SPEAK_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function saveAutoSpeak(enabled: boolean) {
  try {
    localStorage.setItem(AUTO_SPEAK_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

const QUICK_RATINGS: Array<{
  rating: 1 | 2 | 4;
  label: string;
  keyHint: string;
  className: string;
}> = [
  {
    rating: 1,
    label: "不认识",
    keyHint: "1 · 重来",
    className:
      "border-vermilion-500/30 bg-vermilion-500/[0.08] text-vermilion-600 hover:bg-vermilion-500/[0.16]",
  },
  {
    rating: 2,
    label: "模糊",
    keyHint: "2 · 困难",
    className:
      "border-amber-500/30 bg-amber-400/[0.12] text-amber-700 hover:bg-amber-400/[0.22]",
  },
  {
    rating: 4,
    label: "认识",
    keyHint: "3 · 简单",
    className:
      "border-emerald-600/25 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.16]",
  },
];

type Verdict =
  | { kind: "correct"; rating: 1 | 2 | 3 | 4 }
  | { kind: "wrong" }
  | { kind: "revealed" };

interface WordbookPanelProps {
  cards: Flashcard[];
  /** 有评分正在保存：禁用所有判题 / 评分按钮。 */
  busy: boolean;
  /** 「仅看到期」是否开启（单词本轨道切换时会自动关掉）。 */
  dueOnly: boolean;
  courseName: (id: string) => string;
  showCourse: boolean;
  onRate: (card: Flashcard, rating: 1 | 2 | 3 | 4) => Promise<boolean>;
  /** 点击右侧词单速览时跳转到对应词卡（同卡重复点击也能重新定位）。 */
  jumpRequest?: { cardId: string; nonce: number } | null;
  /** 点击生词来源链接，直接回跳到原 PDF / 文档对应页码。 */
  onOpenDocPage?: (docId: string, page?: number) => void;
}

export function WordbookPanel({
  cards,
  busy,
  dueOnly,
  courseName,
  showCourse,
  onRate,
  onOpenDocPage,
  jumpRequest,
}: WordbookPanelProps) {
  const [mode, setMode] = useState<PracticeMode>(readMode);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(readAutoSpeak);
  const [queue, setQueue] = useState<string[]>(() =>
    buildVocabQueue(cards, { limit: cards.length, includeFuture: true }).map((card) => card.id),
  );
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [typed, setTyped] = useState("");
  const [diff, setDiff] = useState<SpellingDiff | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [doneCount, setDoneCount] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // 已经评过分的词：评完可能就不再「到期」，会从父级筛选后的 cards 里消失，
  // 但队列要保留它们，否则队列会边练边缩短、进度条和「第 N / M 词」都会跳。
  const reviewedIdsRef = useRef<Set<string>>(new Set());

  // 卡片集合变化（导入 / 删除 / 评分后到期时间变了）时同步队列：保留已排好的顺序与进度，
  // 只移除消失的卡、追加新卡，避免刚评完一张就被重新排序跳回第一张。
  // 万词词库关键：orderKey 只在 cards 引用变化时重算；同步用 Set 做 O(n)，避免 20,000 词 O(n²) 卡死。
  const orderKey = useMemo(() => cards.map((card) => card.id).join("|"), [cards]);
  const syncedOrderKeyRef = useRef<string | null>(null);
  useEffect(() => {
    // 首次渲染的 queue 已由 state 初始化按同一份 cards 构建，跳过重复排序。
    if (syncedOrderKeyRef.current === null) {
      syncedOrderKeyRef.current = orderKey;
      return;
    }
    syncedOrderKeyRef.current = orderKey;
    const ordered = buildVocabQueue(cards, {
      limit: cards.length,
      includeFuture: true,
    }).map((card) => card.id);
    const orderedSet = new Set(ordered);
    setQueue((prev) => {
      const kept = prev.filter(
        (id) => orderedSet.has(id) || reviewedIdsRef.current.has(id),
      );
      const keptSet = new Set(kept);
      const appended = ordered.filter((id) => !keptSet.has(id));
      const next = [...kept, ...appended];
      if (next.length === prev.length && next.every((id, i) => id === prev[i])) return prev;
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey]);

  const currentId = queue[index] ?? "";
  const currentCard = cards.find((card) => card.id === currentId) ?? null;
  const entry = currentCard ? parseVocabCard(currentCard) : null;
  const modeMeta = MODES.find((item) => item.id === mode) ?? MODES[0];
  const dueCount = useMemo(() => cards.filter((card) => isVocabDueNow(card)).length, [cards]);
  const finished = queue.length > 0 && index >= queue.length;

  // 换词 / 换模式：清掉上一题的揭晓、输入与判定，避免答案串词。
  useEffect(() => {
    setRevealed(false);
    setTyped("");
    setDiff(null);
    setVerdict(null);
    setAttempts(0);
    setNotice(null);
  }, [currentId, mode]);

  const lastJumpNonceRef = useRef(0);
  useEffect(() => {
    if (!jumpRequest || jumpRequest.nonce === lastJumpNonceRef.current) return;
    lastJumpNonceRef.current = jumpRequest.nonce;
    const targetId = jumpRequest.cardId;
    const found = queue.indexOf(targetId);
    if (found >= 0) {
      setIndex(found);
    } else {
      setQueue((prev) => [targetId, ...prev.filter((id) => id !== targetId)]);
      setIndex(0);
    }
  }, [jumpRequest, queue]);

  useEffect(() => {
    if (mode !== "spell") return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [mode, currentId]);

  // 自动朗读：开启后，速刷模式切到新词自动读单词，挖空/默写模式揭晓或答对后自动读单词。
  const spellAnswered = mode === "spell" && (verdict?.kind === "correct" || verdict?.kind === "revealed");
  useEffect(() => {
    if (!autoSpeak || !entry?.word || finished) return;
    const shouldSpeak = mode === "speed" ? true : mode === "cloze" ? revealed : spellAnswered;
    if (!shouldSpeak) return;
    speakText(entry.word);
    return () => {
      stopSpeaking();
    };
  }, [autoSpeak, entry?.word, mode, revealed, spellAnswered, finished]);

  const toggleAutoSpeak = () => {
    const next = !autoSpeak;
    setAutoSpeak(next);
    saveAutoSpeak(next);
    if (!next) stopSpeaking();
  };

  const switchMode = (next: PracticeMode) => {
    if (next === mode) return;
    setMode(next);
    saveMode(next);
  };

  const nextWord = () => setIndex((value) => value + 1);

  const submitReview = async (rating: 1 | 2 | 3 | 4): Promise<boolean> => {
    if (!currentCard || busy || pending) return false;
    setNotice(null);
    setPending(true);
    try {
      const ok = await onRate(currentCard, rating);
      if (!ok) {
        setNotice("评分没有保存成功，再点一次试试");
        return false;
      }
      reviewedIdsRef.current.add(currentCard.id);
      setDoneCount((value) => value + 1);
      return true;
    } finally {
      setPending(false);
    }
  };

  const rateAndNext = async (rating: 1 | 2 | 3 | 4) => {
    const ok = await submitReview(rating);
    if (ok) nextWord();
  };

  const reveal = async () => {
    if (!entry || busy || pending) return;
    if (verdict && verdict.kind !== "wrong") return;
    setRevealed(true);
    setDiff(diffSpellingLetters(typed, entry.word));
    setVerdict({ kind: "revealed" });
    await submitReview(1);
  };

  const judge = async () => {
    if (!entry || busy || pending) return;
    // 已判对 / 已看答案都不能再判一次；写错后允许直接再按回车复判（同一答案会得到同一提示）。
    if (verdict && verdict.kind !== "wrong") return;
    const checked = checkSpelling(typed, entry.word);
    if (checked.correct) {
      const rating = attempts === 0 ? 4 : 3;
      const ok = await submitReview(rating);
      if (ok) setVerdict({ kind: "correct", rating });
      return;
    }
    setAttempts((value) => value + 1);
    setDiff(diffSpellingLetters(typed, entry.word));
    setVerdict({ kind: "wrong" });
  };

  const handleSpellSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (verdict && verdict.kind !== "wrong") {
      nextWord();
      return;
    }
    void judge();
  };

  const retry = () => {
    setTyped("");
    setDiff(null);
    setVerdict(null);
    inputRef.current?.focus();
  };

  const restart = () => {
    reviewedIdsRef.current.clear();
    setQueue(
      buildVocabQueue(cards, { limit: cards.length, includeFuture: true }).map((card) => card.id),
    );
    setIndex(0);
    setDoneCount(0);
  };

  // 键盘：Space 揭晓、1/2/3 评分；默写模式回车判题 / 进入下一词。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      // 让按钮保留原生键盘语义：Space 激活按钮时不要再揭晓 / 判题。
      if (event.code === "Space" && (tag === "BUTTON" || tag === "A")) return;
      if (event.key === "Enter" && (tag === "BUTTON" || tag === "A")) return;
      if (busy || pending) return;
      if (mode === "spell") {
        if (event.key === "Enter" && verdict && verdict.kind !== "wrong") {
          event.preventDefault();
          nextWord();
        }
        return;
      }
      if (!revealed) {
        if (event.code === "Space") {
          event.preventDefault();
          setRevealed(true);
        }
        return;
      }
      if (event.key === "1") void rateAndNext(1);
      else if (event.key === "2") void rateAndNext(2);
      else if (event.key === "3" || event.key === "4") void rateAndNext(4);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // 依赖里带上做题状态：每次换词 / 判题后重新绑定，闭包才拿到最新的一张卡。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, pending, mode, revealed, verdict]);

  if (cards.length === 0) return null;

  const cloze = entry ? buildVocabCloze(entry) : null;
  const clozeSentence = cloze && cloze.found ? (
    <p className="mt-3 text-lead leading-relaxed text-ink-900">
      {cloze.segments.map((segment, i) =>
        segment.kind === "blank" ? (
          <span
            key={`blank-${i}`}
            className={`mx-0.5 rounded px-1 font-mono font-semibold ${
              revealed
                ? "bg-emerald-600/15 text-emerald-700"
                : "bg-amber-400/25 text-amber-800"
            }`}
          >
            {revealed ? segment.answer : segment.value}
          </span>
        ) : (
          <span key={`text-${i}`}>{segment.value}</span>
        ),
      )}
    </p>
  ) : null;

  const meaningText = entry ? entry.meanings.join("；") : "";

  return (
    <div
      className="rounded-2xl border border-ink-900/10 bg-paper-50/70 p-3.5 sm:p-4"
      data-testid="wordbook-practice"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="单词本练习模式"
          className="flex gap-0.5 rounded-xl bg-ink-900/[0.05] p-0.5"
        >
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={mode === item.id}
              data-testid={`wordbook-mode-${item.id}`}
              onClick={() => switchMode(item.id)}
              className={
                mode === item.id
                  ? "rounded-lg bg-paper-50 px-3 py-1.5 text-xs font-semibold text-ink-800 shadow-sm transition"
                  : "rounded-lg px-3 py-1.5 text-xs font-semibold text-ink-500 transition hover:text-ink-700"
              }
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={autoSpeak}
            data-testid="wordbook-auto-speak"
            onClick={toggleAutoSpeak}
            title="开启后，速刷换词或揭晓答案时自动离线朗读单词"
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-meta font-semibold transition ${
              autoSpeak
                ? "border-ocean-500/35 bg-ocean-500/15 text-ocean-700"
                : "border-ink-900/10 bg-paper-50 text-ink-500 hover:text-ink-700"
            }`}
          >
            <SpeakerIcon className="h-3.5 w-3.5" />
            自动朗读{autoSpeak ? "：开" : ""}
          </button>
          <p className="flex items-center gap-1.5 text-meta text-ink-500">
            <ClockIcon className="h-3.5 w-3.5" />
            到期 <span className="font-semibold text-ink-700">{dueCount}</span> 词 · 共{" "}
            {cards.length} 词
            {doneCount > 0 && <span className="text-ink-400">· 本组已练 {doneCount}</span>}
          </p>
        </div>
      </div>
      <p className="mt-1.5 text-meta leading-relaxed text-ink-400">{modeMeta.hint}</p>

      {notice && (
        <p className="mt-2 rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-meta font-medium text-vermilion-600">
          {notice}
        </p>
      )}

      {finished || !entry || !currentCard ? (
        finished ? (
          <div className="mt-3 rounded-2xl border border-emerald-600/20 bg-emerald-500/[0.06] px-4 py-5 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-700">
              <CheckIcon className="h-5 w-5" />
            </span>
            <p className="mt-2 font-display text-base font-bold text-ink-900">这一轮练完了</p>
            <p className="mt-1 text-body text-ink-500">
              共练 {doneCount} 个单词，FSRS 已按评价排好下次复习时间。
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={restart}
                className="btn-primary !px-4 !py-2 text-xs"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                再来一轮
              </button>
              {mode !== "spell" && (
                <button
                  type="button"
                  onClick={() => switchMode("spell")}
                  className="btn-secondary !px-4 !py-2 text-xs"
                >
                  换拼写默写
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className="mt-3 rounded-xl border border-dashed border-ink-900/[0.14] px-3 py-3 text-meta leading-relaxed text-ink-400">
            {dueOnly
              ? "「仅看到期」开着，这一组里没有可练的单词；关掉右上角的「仅看到期」可以练全部单词。"
              : queue.length === 0
                ? "单词本里还没有可练的词：先在下方导入词表或新建第一个单词。"
                : "这张词卡已经不在当前列表里（可能被删除或筛选掉了），点「再来一轮」可以重新排队。"}
          </p>
        )
      ) : (
        <div className="mt-3 rounded-2xl border border-ink-900/[0.08] bg-paper-50 px-3.5 py-3.5 sm:px-4">
          <div className="flex items-center justify-between gap-2 text-meta text-ink-400">
            <span className="font-semibold text-ink-600">
              {modeMeta.label} · 第 {Math.min(index + 1, queue.length)} / {queue.length} 词
            </span>
            <div className="flex items-center gap-1.5">
              {showCourse && (
                <span className="chip border-ink-900/10 bg-paper-50/70 text-ink-500">
                  {courseName(currentCard.courseId)}
                </span>
              )}
            </div>
          </div>
          <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-ink-900/[0.07]">
            <div
              className="h-full rounded-full bg-ocean-600 transition-all duration-300"
              style={{ width: `${Math.round((index / Math.max(1, queue.length)) * 100)}%` }}
            />
          </div>

          {mode === "speed" && (
            <>
              <div className="mt-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words font-display text-3xl font-bold leading-tight text-ink-900">
                    {entry.word}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-500">
                    {entry.phonetic && <span className="font-mono">{entry.phonetic}</span>}
                    {entry.partOfSpeech && (
                      <span className="chip border-ink-900/10 bg-paper-50 text-ink-500">
                        {entry.partOfSpeech}
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <SpeakButton text={entry.word} label={`朗读单词 ${entry.word}`} />
                  {entry.example && (
                    <SpeakButton text={entry.example} label="朗读例句" />
                  )}
                </div>
              </div>
              {revealed && (
                <div className="mt-3 animate-fade-up space-y-1.5 border-t border-ink-900/10 pt-3">
                  <p className="text-lead font-semibold leading-relaxed text-ink-800">
                    {meaningText || "（这张词卡还没有释义）"}
                  </p>
                  {entry.example && (
                    <p className="text-sm leading-relaxed text-ink-600">{entry.example}</p>
                  )}
                  {entry.exampleTranslation && (
                    <p className="text-meta text-ink-400">译文：{entry.exampleTranslation}</p>
                  )}
                  {entry.roots && <p className="text-meta text-ink-400">词根：{entry.roots}</p>}
                  {entry.source && onOpenDocPage && (
                    <button
                      type="button"
                      data-testid="wordbook-source-link"
                      onClick={() =>
                        onOpenDocPage(entry.source!.docId, entry.source!.page ?? undefined)
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-ocean-500/25 bg-ocean-500/10 px-2 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20"
                    >
                      <BookOpenIcon className="h-3.5 w-3.5" />
                      回到原文{entry.source.page ? ` · 第 ${entry.source.page} 页` : ""}
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {mode === "cloze" && (
            <>
              {clozeSentence ?? (
                <p className="mt-3 rounded-xl border border-amber-500/25 bg-amber-400/10 px-3 py-2 text-meta leading-relaxed text-amber-800">
                  这张词卡还没有例句，或例句里找不到「{entry.word}」——可在下方卡片里补一行「例句：…」再回来挖空。
                </p>
              )}
              {revealed ? (
                <div className="mt-3 animate-fade-up space-y-1.5 border-t border-ink-900/10 pt-3">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-xl font-bold text-ink-900">
                      {entry.word}
                    </span>
                    {entry.phonetic && (
                      <span className="font-mono text-sm text-ink-500">{entry.phonetic}</span>
                    )}
                    <SpeakButton text={entry.word} label={`朗读单词 ${entry.word}`} />
                    {entry.example && (
                      <SpeakButton text={entry.example} label="朗读例句" />
                    )}
                  </p>
                  <p className="text-body font-semibold text-ink-800">
                    {meaningText || "（这张词卡还没有释义）"}
                  </p>
                  {entry.source && onOpenDocPage && (
                    <button
                      type="button"
                      data-testid="wordbook-source-link"
                      onClick={() =>
                        onOpenDocPage(entry.source!.docId, entry.source!.page ?? undefined)
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-ocean-500/25 bg-ocean-500/10 px-2 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20"
                    >
                      <BookOpenIcon className="h-3.5 w-3.5" />
                      回到原文{entry.source.page ? ` · 第 ${entry.source.page} 页` : ""}
                    </button>
                  )}
                </div>
              ) : null}
            </>
          )}

          {mode === "spell" && (
            <>
              <div className="mt-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-lead font-semibold leading-relaxed text-ink-800">
                    {meaningText || "（没有释义，只能靠例句判断）"}
                  </p>
                  {entry.partOfSpeech && (
                    <span className="chip mt-1 border-ink-900/10 bg-paper-50 text-ink-500">
                      {entry.partOfSpeech}
                    </span>
                  )}
                  {clozeSentence ? (
                    <div className="opacity-95">{clozeSentence}</div>
                  ) : (
                    entry.phonetic && (
                      <p className="mt-2 font-mono text-sm text-ink-500">{entry.phonetic}</p>
                    )
                  )}
                  {!revealed && (
                    <p className="mt-2 text-meta text-ink-400">
                      提示：<span className="font-mono">{spellingHint(entry.word, 1)}</span>（共{" "}
                      {Array.from(entry.word).length} 个字母）
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <SpeakButton text={entry.word} label="听发音（不显示拼写）" />
                </div>
              </div>

              <form onSubmit={handleSpellSubmit} className="mt-3">
                <div className="flex gap-2">
                  <input
                    ref={inputRef}
                    value={typed}
                    onChange={(event) => {
                      setTyped(event.target.value);
                      if (verdict?.kind === "wrong") {
                        setVerdict(null);
                        setDiff(null);
                      }
                    }}
                    readOnly={Boolean(verdict && verdict.kind !== "wrong")}
                    aria-label="默写单词"
                    data-testid="wordbook-spell-input"
                    placeholder="按释义默写，回车判题"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    className="field min-w-0 flex-1 font-mono"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="btn-primary shrink-0 !px-4 !py-2 text-xs"
                  >
                    {verdict && verdict.kind !== "wrong" ? "下一个" : "判题"}
                  </button>
                </div>
              </form>

              {verdict?.kind === "correct" && (
                <div
                  role="status"
                  className="mt-3 rounded-xl border border-emerald-600/25 bg-emerald-500/10 px-3 py-2.5 text-sm text-emerald-800"
                >
                  <p className="font-semibold">
                    <CheckIcon className="mr-1 inline h-4 w-4" />
                    拼写正确
                  </p>
                  <p className="mt-0.5 text-meta">
                    已记为「{verdict.rating === 4 ? "简单" : "良好"}」
                    {attempts > 0 ? ` · 第 ${attempts + 1} 次输入才写对` : ""}，按回车进入下一个词。
                  </p>
                  {entry.source && onOpenDocPage && (
                    <button
                      type="button"
                      data-testid="wordbook-source-link"
                      onClick={() =>
                        onOpenDocPage(entry.source!.docId, entry.source!.page ?? undefined)
                      }
                      className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-ocean-500/25 bg-paper-50/80 px-2 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/15"
                    >
                      <BookOpenIcon className="h-3.5 w-3.5" />
                      回到原文{entry.source.page ? ` · 第 ${entry.source.page} 页` : ""}
                    </button>
                  )}
                </div>
              )}

              {verdict?.kind === "wrong" && diff && (
                <div
                  role="status"
                  className="mt-3 space-y-1.5 rounded-xl border border-vermilion-500/25 bg-vermilion-500/[0.06] px-3 py-2.5"
                >
                  <p className="text-meta font-semibold text-vermilion-600">{diff.hint}</p>
                  <p className="text-sm text-ink-600">
                    你写的：
                    <DiffText segments={diff.typedSegments} side="typed" />
                  </p>
                  <p className="text-sm text-ink-600">
                    正确：
                    <DiffText segments={diff.answerSegments} side="answer" />
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={retry}
                      className="btn-secondary !px-3 !py-1.5 text-xs"
                    >
                      再试一次
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void reveal()}
                      className="rounded-lg border border-vermilion-500/25 bg-paper-50 px-3 py-1.5 text-xs font-semibold text-vermilion-600 transition hover:bg-vermilion-500/10 disabled:opacity-50"
                    >
                      显示答案（记「重来」）
                    </button>
                  </div>
                </div>
              )}

              {verdict?.kind === "revealed" && (
                <div
                  role="status"
                  className="mt-3 space-y-1 rounded-xl border border-amber-500/30 bg-amber-400/10 px-3 py-2.5"
                >
                  <p className="flex flex-wrap items-center gap-2 text-base font-semibold text-ink-900">
                    <span className="font-display">{entry.word}</span>
                    {entry.phonetic && (
                      <span className="font-mono text-sm font-normal text-ink-500">
                        {entry.phonetic}
                      </span>
                    )}
                    <SpeakButton text={entry.word} label={`朗读单词 ${entry.word}`} />
                  </p>
                  <p className="text-meta text-amber-800">
                    已记为「重来」，稍后还会再考一次；按回车进入下一个词。
                  </p>
                  {entry.source && onOpenDocPage && (
                    <button
                      type="button"
                      data-testid="wordbook-source-link"
                      onClick={() =>
                        onOpenDocPage(entry.source!.docId, entry.source!.page ?? undefined)
                      }
                      className="mt-1 inline-flex items-center gap-1 rounded-lg border border-ocean-500/25 bg-paper-50/80 px-2 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/15"
                    >
                      <BookOpenIcon className="h-3.5 w-3.5" />
                      回到原文{entry.source.page ? ` · 第 ${entry.source.page} 页` : ""}
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {mode !== "spell" && (
            <div className="mt-3">
              {!revealed ? (
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="btn-primary w-full justify-center !py-2.5 text-sm"
                >
                  {mode === "cloze" ? "显示单词 (Space)" : "显示释义 (Space)"}
                </button>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {QUICK_RATINGS.map((item) => (
                    <button
                      key={item.rating}
                      type="button"
                      disabled={busy}
                      onClick={() => void rateAndNext(item.rating)}
                      className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-xs font-semibold transition active:scale-[0.98] disabled:opacity-50 ${item.className}`}
                    >
                      <span>{item.label}</span>
                      <span className="mt-0.5 text-meta font-normal opacity-75">
                        {item.keyHint}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 逐字差异渲染：正确正常显示，写错 / 多写标红，漏写标黄。 */
function DiffText({
  segments,
  side,
}: {
  segments: SpellingDiff["typedSegments"];
  side: "typed" | "answer";
}) {
  return (
    <span className="break-all font-mono">
      {segments.map((segment, index) => {
        if (segment.kind === "ok") return <span key={index}>{segment.text}</span>;
        if (side === "typed") {
          return segment.kind === "extra" ? (
            <span key={index} className="text-vermilion-600 line-through decoration-2">
              {segment.text}
            </span>
          ) : (
            <span
              key={index}
              className="rounded bg-vermilion-500/15 text-vermilion-600 underline decoration-vermilion-500/60 decoration-2"
            >
              {segment.text}
            </span>
          );
        }
        return (
          <span
            key={index}
            className="rounded bg-amber-400/30 px-0.5 text-amber-800 underline decoration-amber-600/50 decoration-2"
          >
            {segment.text}
          </span>
        );
      })}
    </span>
  );
}
