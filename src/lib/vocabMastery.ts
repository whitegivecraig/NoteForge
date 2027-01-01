import type { Flashcard } from "./api";
import { isVocabCard, isVocabKilled, vocabWordFromFront } from "./vocab.ts";

/**
 * 英文精读「生词」判定（v2.6）：
 * 不看「是否在单词本 / 词书里」，而是看背词掌握情况：
 * 1) 有背词记录的词：按 FSRS 状态 + 稳定度 + lapses 判「已掌握 / 不牢 / 学习中」；
 * 2) 没背过的词：按已复习词的表现估计用户词汇水平（1PL IRT），
 *    低于当前水平档位的未学词推断为熟词，高于当前水平档位的才按生词；
 *    为避免「水平高就认为所有生僻词都会」，能推断为熟词的档位最高只到前 8000 词。
 */

export type VocabMastery = "mastered" | "fragile" | "learning" | "killed" | "unseen";

/** 已掌握阈值：review 状态且稳定度 ≥ 3 天、没有遗忘记录。 */
export const MASTERED_STABILITY_DAYS = 3;

/** 各词频档位的难度（logit，越大越难）。档 0–5 对应前 1000 / 2000 / 4000 / 8000 / 15000 / 以外。 */
export const LEVEL_BAND_DIFFICULTIES = [-2, -1, 0, 1, 2, 3] as const;

export const LEVEL_BAND_LABELS = [
  "前 1000 词",
  "1001–2000 词",
  "2001–4000 词",
  "4001–8000 词",
  "8001–15000 词",
  "15000 词以外/未收录",
] as const;

/** 没有任何背词记录时，默认为已掌握到前 4000 词。 */
export const DEFAULT_LEVEL_BAND_CUTOFF = 2;
/** 未学词最多只能被推断为「前 8000 词」以内是熟词；更生僻的未学词仍按生词。 */
export const MAX_INFERRED_BAND_CUTOFF = 3;
export const MIN_LEVEL_BAND_CUTOFF = 0;

const LEVEL_PRIOR_SD = 1.5;
const LEVEL_GRID_MIN = -4;
const LEVEL_GRID_MAX = 5;
const LEVEL_GRID_STEP = 0.05;

const UNLISTED_BAND = 5;

function clampBand(band: number): number {
  if (!Number.isFinite(band)) return UNLISTED_BAND;
  return Math.min(5, Math.max(0, Math.floor(band)));
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

/** 根据一张单词卡的 FSRS 状态判断掌握程度（不依赖词频，也不看是否在词书里）。 */
export function classifyVocabMastery(card: Flashcard | null | undefined): VocabMastery {
  if (!card) return "unseen";
  if (isVocabKilled(card)) return "killed";
  const state = Number(card.state ?? 0);
  const reps = Number(card.reps ?? 0);
  if (reps <= 0 && state === 0) return "unseen";
  const stability = Number(card.stability ?? 0);
  const lapses = Number(card.lapses ?? 0);
  if (state === 1) return "learning";
  if (state === 3) return "learning";
  if (state === 2) {
    if (stability >= MASTERED_STABILITY_DAYS && lapses === 0) return "mastered";
    return "fragile";
  }
  // 非标准 state 兜底：按稳定度与遗忘次数判断。
  if (stability >= MASTERED_STABILITY_DAYS && lapses === 0) return "mastered";
  return lapses > 0 || reps > 0 ? "fragile" : "unseen";
}

export interface VocabLevelEstimate {
  /** 估计的词汇能力（IRT logit）。 */
  theta: number;
  /** 未学词低于等于该档位（0–3）时推断为熟词，高于则按生词。 */
  cutoff: number;
  reviewedCount: number;
  masteredCount: number;
}

export function levelBandLabel(band: number): string {
  return LEVEL_BAND_LABELS[clampBand(band)] ?? LEVEL_BAND_LABELS[5];
}

/** 从已复习（有背词记录）的单词卡估计用户词汇水平与「未学词推断为熟词」的最高档位。 */
export function estimateVocabLevel(
  cards: readonly Flashcard[],
  bandOf: (word: string) => number | null,
): VocabLevelEstimate {
  const observations: { band: number; mastered: boolean }[] = [];
  let reviewedCount = 0;
  let masteredCount = 0;
  for (const card of cards) {
    // 只统计单词本里的词卡；学科闪卡（高数/错题等）不参与词汇水平估计。
    if (!isVocabCard(card)) continue;
    const mastery = classifyVocabMastery(card);
    if (mastery === "unseen" || mastery === "killed") continue;
    const rawWord = vocabWordFromFront(card.frontMd) || card.frontMd;
    const rawBand = bandOf(rawWord);
    if (rawBand == null) continue;
    const band = clampBand(rawBand);
    const mastered = mastery === "mastered";
    observations.push({ band, mastered });
    reviewedCount += 1;
    if (mastered) masteredCount += 1;
  }
  if (observations.length === 0) {
    return {
      theta: 0,
      cutoff: DEFAULT_LEVEL_BAND_CUTOFF,
      reviewedCount,
      masteredCount,
    };
  }

  // 1PL IRT 的 MAP 估计：网格搜索 theta 最大化 Σ log P(结果 | θ, 难度档) − θ²/(2σ²)。
  let bestTheta = 0;
  let bestLogLikelihood = -Infinity;
  for (let t = LEVEL_GRID_MIN; t <= LEVEL_GRID_MAX + 1e-9; t += LEVEL_GRID_STEP) {
    const theta = Math.round(t * 100) / 100;
    let ll = -(theta * theta) / (2 * LEVEL_PRIOR_SD * LEVEL_PRIOR_SD);
    for (const ob of observations) {
      const p = sigmoid(theta - LEVEL_BAND_DIFFICULTIES[ob.band]);
      ll += Math.log(Math.max(ob.mastered ? p : 1 - p, 1e-6));
    }
    if (ll > bestLogLikelihood) {
      bestLogLikelihood = ll;
      bestTheta = theta;
    }
  }

  let cutoff = MIN_LEVEL_BAND_CUTOFF;
  for (let b = 0; b <= MAX_INFERRED_BAND_CUTOFF; b += 1) {
    if (sigmoid(bestTheta - LEVEL_BAND_DIFFICULTIES[b]) >= 0.5) cutoff = b;
  }
  return {
    theta: bestTheta,
    cutoff: Math.min(MAX_INFERRED_BAND_CUTOFF, Math.max(MIN_LEVEL_BAND_CUTOFF, cutoff)),
    reviewedCount,
    masteredCount,
  };
}

export type ArticleWordKind =
  | "mastered"
  | "fragile"
  | "learning"
  | "killed"
  | "inferred-known"
  | "pending"
  | "inferred-new";

export interface ArticleWordVerdict {
  kind: ArticleWordKind;
  /** 是否按「生词」标黄并计入高频生词 / 本文生词列表。 */
  isNew: boolean;
  /** 查词面板上的短徽标。 */
  shortLabel: string;
  /** 完整判定依据（徽标 title 与详情用）。 */
  detail: string;
  mastery: VocabMastery;
  band: number | null;
}

function formatStability(value: number): string {
  const s = Number.isFinite(value) ? Math.max(0, value) : 0;
  return s >= 10 ? s.toFixed(0) : s.toFixed(1).replace(/\.0$/, "");
}

/** 对文章里的一个词给出「生词 / 熟词」判定；band 为 null 表示词频表还没加载完，未学词先不判定。 */
export function classifyArticleWord(
  card: Flashcard | null | undefined,
  band: number | null,
  level: VocabLevelEstimate,
): ArticleWordVerdict {
  const mastery = classifyVocabMastery(card);
  if (mastery === "killed") {
    return {
      kind: "killed",
      isNew: false,
      shortLabel: "熟词 · 已斩杀",
      detail: "已斩杀：这个词被标记为过易，不再计入生词。",
      mastery,
      band,
    };
  }
  if (mastery === "mastered") {
    const stability = formatStability(Number(card?.stability ?? 0));
    return {
      kind: "mastered",
      isNew: false,
      shortLabel: "熟词 · 已掌握",
      detail: `已掌握：背词记忆稳定（稳定度 ${stability} 天，无遗忘记录）。`,
      mastery,
      band,
    };
  }
  if (mastery === "learning") {
    const relearning = Number(card?.state ?? 0) === 3;
    return {
      kind: "learning",
      isNew: true,
      shortLabel: relearning ? "生词 · 重学中" : "生词 · 学习中",
      detail: relearning
        ? "生词：上次背词点过不认识/模糊，正在重学。"
        : "生词：背词点过模糊/不认识，还在学习中。",
      mastery,
      band,
    };
  }
  if (mastery === "fragile") {
    const stability = formatStability(Number(card?.stability ?? 0));
    const lapses = Number(card?.lapses ?? 0);
    return {
      kind: "fragile",
      isNew: true,
      shortLabel: "生词 · 背词不牢",
      detail:
        lapses > 0
          ? `生词：背过但还不牢（曾遗忘 ${lapses} 次，稳定度 ${stability} 天）。`
          : `生词：背过但还不牢（稳定度仅 ${stability} 天，不足 ${MASTERED_STABILITY_DAYS} 天）。`,
      mastery,
      band,
    };
  }

  // 未学（词本里的新卡或完全不在词本里）：按整体词汇水平 + 词频档位推断。
  if (band == null) {
    return {
      kind: "pending",
      isNew: false,
      shortLabel: "未判定",
      detail: "词频表加载中，暂不判定是否生词。",
      mastery,
      band: null,
    };
  }
  const safeBand = clampBand(band);
  const cutoff = Math.min(MAX_INFERRED_BAND_CUTOFF, Math.max(MIN_LEVEL_BAND_CUTOFF, level.cutoff));
  if (safeBand <= cutoff) {
    return {
      kind: "inferred-known",
      isNew: false,
      shortLabel: "熟词 · 按水平推断",
      detail: `未背过；按背词记录估计已掌握到「${levelBandLabel(cutoff)}」，该词属于「${levelBandLabel(safeBand)}」，推断为熟词。`,
      mastery,
      band: safeBand,
    };
  }
  return {
    kind: "inferred-new",
    isNew: true,
    shortLabel: "生词 · 未学过",
    detail: `未背过；按背词记录估计掌握到「${levelBandLabel(cutoff)}」，该词属于「${levelBandLabel(safeBand)}」，超出当前水平，按生词处理。`,
    mastery,
    band: safeBand,
  };
}
