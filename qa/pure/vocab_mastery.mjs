// v2.6 英文精读「生词」判定纯函数用例：
// 按背词掌握度（FSRS）+ 词频水平推断，不再按「是否在单词本」；词频数据懒加载分档；
// 顺带覆盖词形误判修复（is←i / an←and / with←wither / will←willing）。
import assert from "node:assert/strict";
import { check } from "./env.mjs";
import {
  classifyVocabMastery,
  estimateVocabLevel,
  classifyArticleWord,
  LEVEL_BAND_LABELS,
} from "../../src/lib/vocabMastery.ts";
import {
  buildWordFrequencyIndex,
  UNLISTED_FREQUENCY_BAND,
} from "../../src/lib/wordFrequency.ts";
import { WORD_FREQUENCY_BAND_TEXTS } from "../../src/lib/wordFrequencyData.ts";
import {
  buildVocabLookupIndex,
  vocabIndexMatches,
  wordMatchesVocab,
  getVocabCardIndex,
  findLocalVocabCard,
  pickVocabCardForToken,
} from "../../src/lib/wordLookup.ts";

function makeCard(overrides = {}) {
  return {
    id: "c1",
    courseId: "vocab-course",
    noteId: null,
    excerptId: null,
    frontMd: "abandon\n/əˈbændən/",
    backMd: "v. 放弃",
    sourceType: "manual",
    tags: ["单词"],
    state: 0,
    due: null,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    createdAt: "2026-12-31T00:00:00Z",
    updatedAt: "2026-12-31T00:00:00Z",
    ...overrides,
  };
}

export async function runVocabMastery() {
  check("v2.6 生词判定：按 FSRS 背词记录区分 已掌握/不牢/学习中/未学/斩杀", () => {
    assert.equal(classifyVocabMastery(null), "unseen");
    assert.equal(classifyVocabMastery(makeCard()), "unseen");
    assert.equal(classifyVocabMastery(makeCard({ tags: ["单词", "斩杀"] })), "killed");
    assert.equal(classifyVocabMastery(makeCard({ state: 1, stability: 0.3, reps: 1 })), "learning");
    assert.equal(classifyVocabMastery(makeCard({ state: 3, stability: 0.28, lapses: 2, reps: 5 })), "learning");
    // 一次「认识」后 FSRS 稳定度 5.8 天 → 已掌握
    assert.equal(classifyVocabMastery(makeCard({ state: 2, stability: 5.8, reps: 1, lapses: 0 })), "mastered");
    // 模糊后回流记住（稳定度 <3 天）→ 不牢，按生词
    assert.equal(classifyVocabMastery(makeCard({ state: 2, stability: 1.16, reps: 2, lapses: 0 })), "fragile");
    assert.equal(classifyVocabMastery(makeCard({ state: 2, stability: 8, reps: 4, lapses: 1 })), "fragile");
  });

  check("v2.6 词汇水平估计：无记录默认前 4000；连难词都记得升到最高档；简单词也模糊会降档", () => {
    const noCards = estimateVocabLevel([], () => 5);
    assert.equal(noCards.cutoff, 2);
    assert.equal(noCards.reviewedCount, 0);
    assert.equal(LEVEL_BAND_LABELS[2], "2001–4000 词");

    // 难词 abbreviation（档 5）一次记住 → 水平升到推断上限（前 8000 词）
    const hardWord = makeCard({ frontMd: "abbreviation", state: 2, stability: 5.8, reps: 1 });
    const high = estimateVocabLevel([hardWord], (word) => (word === "abbreviation" ? 5 : 5));
    assert.equal(high.reviewedCount, 1);
    assert.equal(high.masteredCount, 1);
    assert.equal(high.cutoff, 3);
    assert.ok(high.theta > 1);

    // 简单词 abandon（档 3）点模糊 → 水平降到前 2000 词
    const easyFail = makeCard({ frontMd: "abandon", state: 1, stability: 0.3, reps: 1 });
    const low = estimateVocabLevel([easyFail], (word) => (word === "abandon" ? 3 : 5));
    assert.equal(low.reviewedCount, 1);
    assert.equal(low.cutoff, 1);
    assert.ok(low.theta < 0);

    // 全部词都记得（跨各档）→ 取上限 3，不会把未学的生僻词也推断成熟词
    const strong = ["god", "around", "practice", "abandon", "drama", "abbreviation"].map((word, i) =>
      makeCard({
        id: `s${i}`,
        frontMd: word,
        state: 2,
        stability: 5.8,
        reps: 1,
        lapses: 0,
      }),
    );
    const bands = { god: 0, around: 0, practice: 1, abandon: 3, drama: 4, abbreviation: 5 };
    const strongLevel = estimateVocabLevel(strong, (word) => bands[word] ?? 5);
    assert.equal(strongLevel.cutoff, 3);

    // 多个简单词都模糊 → 仍保底前 1000 词，不会把 the/a 这类功能词也标生词
    const weak = ["god", "around", "stay", "watch"].map((word, i) =>
      makeCard({ id: `w${i}`, frontMd: word, state: 1, stability: 0.3, reps: 1 }),
    );
    const weakLevel = estimateVocabLevel(weak, (word) => (word === "god" ? 0 : 1));
    assert.equal(weakLevel.cutoff, 0);

    // 学科闪卡（非单词本卡片）不参与词汇水平估计
    const subjectCard = makeCard({
      id: "subj",
      frontMd: "abbreviation",
      tags: ["高数"],
      state: 2,
      stability: 20,
      reps: 5,
    });
    const withSubject = estimateVocabLevel([subjectCard], () => 5);
    assert.equal(withSubject.reviewedCount, 0);
    assert.equal(withSubject.cutoff, 2);
  });

  check("v2.6 文章词判定：模糊/不认识/不牢算生词，已掌握不算；未学词按当前水平档位截断", () => {
    const level = estimateVocabLevel([], () => 5); // cutoff 2：前 4000
    const mastered = classifyArticleWord(
      makeCard({ frontMd: "stadium", state: 2, stability: 5.8, reps: 1 }),
      3,
      level,
    );
    assert.equal(mastered.kind, "mastered");
    assert.equal(mastered.isNew, false);

    const fragile = classifyArticleWord(
      makeCard({ frontMd: "unbearable", state: 2, stability: 1.16, reps: 2 }),
      4,
      level,
    );
    assert.equal(fragile.kind, "fragile");
    assert.equal(fragile.isNew, true);
    assert.ok(fragile.shortLabel.includes("生词"));

    const learning = classifyArticleWord(
      makeCard({ frontMd: "cholesterol", state: 3, stability: 0.28, lapses: 2, reps: 5 }),
      4,
      level,
    );
    assert.equal(learning.kind, "learning");
    assert.equal(learning.isNew, true);

    const killed = classifyArticleWord(makeCard({ tags: ["单词", "斩杀"] }), 0, level);
    assert.equal(killed.kind, "killed");
    assert.equal(killed.isNew, false);

    // 未学过：档 0–2 推断熟词，档 3 及以上按生词（与是否在单词本无关）
    assert.equal(classifyArticleWord(makeCard(), 0, level).kind, "inferred-known");
    assert.equal(classifyArticleWord(makeCard(), 0, level).isNew, false);
    assert.equal(classifyArticleWord(makeCard(), 2, level).isNew, false);
    assert.equal(classifyArticleWord(makeCard(), 3, level).kind, "inferred-new");
    assert.equal(classifyArticleWord(makeCard(), 3, level).isNew, true);
    assert.equal(classifyArticleWord(undefined, 5, level).isNew, true);

    // 词频表未加载完时，未学词不先标黄
    const pending = classifyArticleWord(makeCard(), null, level);
    assert.equal(pending.kind, "pending");
    assert.equal(pending.isNew, false);

    // 高水平（cutoff 3）时 abandon（档 3）不算生词；低水平（cutoff 1）时 abandon（档 3）算生词
    const highLevel = { theta: 2, cutoff: 3, reviewedCount: 10, masteredCount: 9 };
    const lowLevel = { theta: -1, cutoff: 1, reviewedCount: 10, masteredCount: 2 };
    assert.equal(classifyArticleWord(makeCard(), 3, highLevel).isNew, false);
    assert.equal(classifyArticleWord(makeCard(), 3, lowLevel).isNew, true);
    // 但无论水平多高，未学过的 abbreviation（档 5）仍按生词
    assert.equal(classifyArticleWord(makeCard(), 5, highLevel).isNew, true);
  });

  check("v2.6 词形误判修复：is←i / an←and / with←wither / will←willing 不再命中，正常词形仍匹配", () => {
    assert.equal(wordMatchesVocab("i", "is"), false);
    assert.equal(wordMatchesVocab("and", "an"), false);
    assert.equal(wordMatchesVocab("wither", "with"), false);
    assert.equal(wordMatchesVocab("willing", "will"), false);
    assert.equal(wordMatchesVocab("be", "bed"), false);

    assert.equal(wordMatchesVocab("deliberate", "Deliberate"), true);
    assert.equal(wordMatchesVocab("practice", "practices"), true);
    assert.equal(wordMatchesVocab("practice", "practiced"), true);
    assert.equal(wordMatchesVocab("study", "studies"), true);
    assert.equal(wordMatchesVocab("run", "runner"), true);
    assert.equal(wordMatchesVocab("curiosity", "cat"), false);

    const index = buildVocabLookupIndex([
      "i", "and", "wither", "willing", "be", "practice", "study", "run", "creation", "abandon",
    ]);
    const tokens = [
      "is", "an", "with", "will", "bed", "practices", "practiced", "studies", "study",
      "runner", "runners", "running", "creation", "create", "abandoned", "curiosity", "cat", "",
    ];
    for (const token of tokens) {
      const expected = ["i", "and", "wither", "willing", "be", "practice", "study", "run", "creation", "abandon"]
        .some((word) => wordMatchesVocab(word, token));
      assert.equal(vocabIndexMatches(index, token), expected, `token=${token}`);
    }
    assert.equal(vocabIndexMatches(index, "is"), false);
    assert.equal(vocabIndexMatches(index, "an"), false);
    assert.equal(vocabIndexMatches(index, "with"), false);
    assert.equal(vocabIndexMatches(index, "will"), false);
    assert.equal(vocabIndexMatches(index, "bed"), false);
  });

  check("v2.6 卡片索引：功能词不误命中原词卡；多张命中时优先取有复习记录的卡", () => {
    const iCard = makeCard({ id: "i", frontMd: "i", backMd: "pron. 我" });
    const cards = [
      iCard,
      makeCard({ id: "new1", frontMd: "abandon", backMd: "v. 放弃" }),
      makeCard({ id: "rev1", frontMd: "abandon", backMd: "v. 放弃；抛弃", state: 2, stability: 5.8, reps: 1 }),
      makeCard({ id: "study", frontMd: "study", backMd: "v. 学习" }),
      makeCard({ id: "studied", frontMd: "studied", backMd: "v. 研究（过去式）" }),
    ];
    const idx = getVocabCardIndex(cards);
    assert.equal(findLocalVocabCard("is", cards), null);
    assert.equal(pickVocabCardForToken(idx, "is"), null);
    assert.equal(pickVocabCardForToken(idx, "abandoned")?.id, "rev1");
    assert.equal(pickVocabCardForToken(idx, "studies")?.id, "study");
    assert.equal(findLocalVocabCard("abandoned", cards)?.word, "abandon");
  });

  check("v2.6 词频分档数据：abandon 比 abbreviation 常见；常用词/缩写/复合词有合理档位", () => {
    const index = buildWordFrequencyIndex(WORD_FREQUENCY_BAND_TEXTS);
    assert.equal(index.bandOf("know"), 0);
    assert.equal(index.bandOf("is"), 0);
    assert.equal(index.bandOf("a"), 0);
    assert.equal(index.bandOf("abandon"), 3);
    assert.equal(index.bandOf("abbreviation"), UNLISTED_FREQUENCY_BAND);
    assert.equal(index.bandOf("fluency"), UNLISTED_FREQUENCY_BAND);
    assert.equal(index.bandOf("deliberate"), 4);
    assert.ok(index.bandOf("abandon") < index.bandOf("abbreviation"));
    assert.equal(index.bandOf("don't"), 0);
    assert.equal(index.bandOf("well-being"), 0);
    // 常见词形（含屈折变化）应落在较常见档位，而不是被当成生僻词：studies 本词在档 2（前 4000），不可落到档 3+。
    assert.ok(index.bandOf("studies") <= 2);
    assert.equal(index.bandOf(""), UNLISTED_FREQUENCY_BAND);
  });
}
