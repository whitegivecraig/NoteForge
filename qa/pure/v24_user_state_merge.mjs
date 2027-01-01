// v2.4.0 同步修复纯函数用例：用户状态（sync_kv）跨端合并收敛性与书签删除墓碑。
// 覆盖 docs/experience-v2.4-maintree-r2-20270101/report.md 的 3 个 P2：
// - P2-1 单词本速览死胡同（组件测试在 smoke，这里不涉及）
// - P2-2 书签删除被并集合并复活 → mergeBookmarks / applyBookmarkList / canonicalBookmarksFromNative
// - P2-3 word-encounters 合并不收敛 → mergeWordEncounters / mergeFocusSessions 顺序无关 + 双设备模拟
import assert from "node:assert/strict";
import { check } from "./env.mjs";
import {
  aliveBookmarkPages,
  applyBookmarkList,
  canonicalBookmarksFromNative,
  mergeBookmarks,
  mergeFocusSessions,
  mergeValues,
  mergeWordEncounters,
} from "../../src/lib/userStateMerge.ts";

const BASE_NOW = 1798789000000;

/** 双设备拉取循环：完全复刻 userStateSync.pullUserStatesInner 的合并分支（合并 → bump → 上传）。 */
function simulatePull(syncer, self, other) {
  const merged = mergeValues(syncer.id, self.value, other.value, self.ts, other.ts);
  assert.notEqual(merged, null, "mergeValues 应返回合并结果");
  if (merged !== self.value || merged !== other.value) {
    const ts = Math.max(BASE_NOW, self.ts, other.ts) + 1;
    self.value = merged;
    self.ts = ts;
    return { id: syncer.id, value: merged, updatedAt: ts };
  }
  return null;
}

function runTwoDeviceRounds(id, aInit, bInit, rounds = 6) {
  const a = { ...aInit };
  const b = { ...bInit };
  let uploads = 0;
  for (let i = 0; i < rounds; i += 1) {
    if (simulatePull({ id }, a, b)) uploads += 1;
    if (simulatePull({ id }, b, a)) uploads += 1;
  }
  return { a, b, uploads };
}

export async function runV24UserStateMerge() {
  // ---------------------------------------------------------------------------
  // P2-3 高频生词：结果与参数先后无关、幂等，双设备一次交换后收敛
  // ---------------------------------------------------------------------------
  check("v2.4.0 同步修复 P2-3 mergeWordEncounters：两台设备各自在不同文章遇到同一词，合并结果与参数顺序无关且幂等", () => {
    const a = JSON.stringify({
      die: { word: "die", count: 1, lastSeenAt: 1000, sources: ["文章A"] },
      matrix: { word: "matrix", count: 2, lastSeenAt: 500, sources: ["线代", "高数"] },
    });
    const b = JSON.stringify({
      die: { word: "die", count: 3, lastSeenAt: 2000, sources: ["文章B"] },
      matrix: { word: "matrix", count: 1, lastSeenAt: 900, sources: ["概率"] },
    });
    const ab = mergeWordEncounters(a, b);
    const ba = mergeWordEncounters(b, a);
    assert.equal(ab, ba, "merge(A,B) 必须逐字节等于 merge(B,A)");
    assert.equal(mergeWordEncounters(ab, ab), ab, "merge(X,X) 应等于 X（幂等）");
    const die = JSON.parse(ab).die;
    assert.deepEqual(die.sources, ["文章A", "文章B"]);
    assert.equal(die.count, 3);
    assert.equal(die.lastSeenAt, 2000);
    const matrix = JSON.parse(ab).matrix;
    assert.deepEqual(matrix.sources, ["线代", "高数", "概率"].sort());
    assert.equal(matrix.count, 3);
    assert.equal(matrix.lastSeenAt, 900);
    // 规范输出：对象 key 按码位排序
    assert.deepEqual(Object.keys(JSON.parse(ab)), ["die", "matrix"]);
  });

  check("v2.4.0 同步修复 P2-3 双设备模拟：word-encounters 拉取 6 轮只在前两轮各上传一次，之后两端值与时间戳完全一致", () => {
    const aInit = {
      value: JSON.stringify({ die: { word: "die", count: 1, lastSeenAt: 1000, sources: ["文章A"] } }),
      ts: BASE_NOW,
    };
    const bInit = {
      value: JSON.stringify({ die: { word: "die", count: 2, lastSeenAt: 2000, sources: ["文章B"] } }),
      ts: BASE_NOW - 500,
    };
    const { a, b, uploads } = runTwoDeviceRounds("word-encounters", aInit, bInit, 6);
    assert.equal(uploads, 2, `应只上传 2 次（A 合并一次 + B 采纳一次），实际 ${uploads}`);
    assert.equal(a.value, b.value);
    assert.deepEqual(JSON.parse(a.value).die.sources, ["文章A", "文章B"]);
    // 再次互相拉取也不应再产生变更
    assert.equal(simulatePull({ id: "word-encounters" }, a, b), null);
    assert.equal(simulatePull({ id: "word-encounters" }, b, a), null);
  });

  check("v2.4.0 同步修复 P2-3 mergeWordEncounters：sources 超过 20 个时截断结果仍与顺序无关，单词超过 1000 条按 (lastSeenAt, word) 确定性裁剪", () => {
    const sourcesA = Array.from({ length: 15 }, (_, i) => `src-a-${String(i).padStart(2, "0")}`);
    const sourcesB = Array.from({ length: 12 }, (_, i) => `src-b-${String(i).padStart(2, "0")}`);
    const a = JSON.stringify({ die: { word: "die", count: 1, lastSeenAt: 1, sources: sourcesA } });
    const b = JSON.stringify({ die: { word: "die", count: 2, lastSeenAt: 2, sources: sourcesB } });
    assert.equal(mergeWordEncounters(a, b), mergeWordEncounters(b, a));
    const merged = JSON.parse(mergeWordEncounters(a, b));
    assert.equal(merged.die.sources.length, 20);
    assert.equal(new Set(merged.die.sources).size, 20);
    assert.ok(merged.die.count >= 20);

    const makeMap = (prefix, count, base) => {
      const out = {};
      for (let i = 0; i < count; i += 1) {
        const word = `${prefix}-${String(i).padStart(4, "0")}`;
        out[word] = { word, count: 1, lastSeenAt: base + i, sources: [`s-${i}`] };
      }
      return JSON.stringify(out);
    };
    const bigA = makeMap("w", 700, 10);
    const bigB = makeMap("x", 700, 500);
    const bigAB = mergeWordEncounters(bigA, bigB);
    assert.equal(bigAB, mergeWordEncounters(bigB, bigA));
    const words = Object.keys(JSON.parse(bigAB));
    assert.equal(words.length, 1000);
    // 保留的是 lastSeenAt 更大的那 1000 条：x-0500 起（500..1199）全部保留
    assert.ok(words.includes("x-0699"));
    assert.ok(words.includes("w-0699"));
  });

  // ---------------------------------------------------------------------------
  // P2-2 书签删除墓碑
  // ---------------------------------------------------------------------------
  check("v2.4.0 同步修复 P2-2 mergeBookmarks：一方删除墓碑压住另一方旧存活项，删除后重新收藏（createdAt 更晚）则存活", () => {
    const aliveOld = JSON.stringify([{ page: 11, createdAt: "2026-12-01T00:00:00.000Z" }]);
    const tombstone = JSON.stringify([
      { page: 11, createdAt: "2026-12-01T00:00:00.000Z", deletedAt: BASE_NOW },
    ]);
    const ab = mergeBookmarks(aliveOld, tombstone, BASE_NOW - 10, BASE_NOW);
    assert.equal(ab, mergeBookmarks(tombstone, aliveOld, BASE_NOW, BASE_NOW - 10));
    assert.equal(ab, tombstone, "旧存活项不能复活已删书签（保留墓碑）");
    assert.deepEqual(aliveBookmarkPages(ab), []);

    const aliveNew = JSON.stringify([{ page: 11, createdAt: "2027-01-02T00:00:00.000Z" }]);
    const readded = mergeBookmarks(aliveNew, tombstone, BASE_NOW + 1000, BASE_NOW);
    assert.deepEqual(aliveBookmarkPages(readded), [11]);
    assert.equal(readded, mergeBookmarks(tombstone, aliveNew, BASE_NOW, BASE_NOW + 1000));
    assert.equal(readded, aliveNew);
  });

  check("v2.4.0 同步修复 P2-2 mergeBookmarks：页码并集保活，双方各自删除的墓碑取较晚时刻，结果按页码排序且顺序无关", () => {
    const a = JSON.stringify([
      { page: 5, createdAt: "2026-12-01T00:00:00.000Z" },
      { page: 2, createdAt: "2026-12-01T00:00:00.000Z", deletedAt: BASE_NOW - 50 },
    ]);
    const b = JSON.stringify([
      { page: 3, createdAt: "2026-12-02T00:00:00.000Z" },
      { page: 2, createdAt: "2026-12-01T00:00:00.000Z", deletedAt: BASE_NOW - 10 },
    ]);
    const ab = mergeBookmarks(a, b);
    assert.equal(ab, mergeBookmarks(b, a));
    assert.equal(mergeBookmarks(ab, ab), ab);
    const items = JSON.parse(ab);
    assert.deepEqual(items.map((item) => item.page), [2, 3, 5]);
    assert.equal(items[0].deletedAt, BASE_NOW - 10);
    assert.deepEqual(aliveBookmarkPages(ab), [3, 5]);
  });

  check("v2.4.0 同步修复 P2-2 旧版纯空数组清空（报告复现路径）：本机 [] 时间戳更新时不再被远端旧书签并集复活", () => {
    const remoteOld = JSON.stringify([{ page: 11, createdAt: "2026-12-01T00:00:00.000Z" }]);
    // 本机删除后 localStorage = []、meta 时间戳更新（旧版 / 手工写入没有墓碑）
    assert.equal(mergeValues("bookmarks:bd45", "[]", remoteOld, BASE_NOW + 2000, BASE_NOW), "[]");
    // 反向：本机仍是旧书签，远端已清空且时间更新 → 采纳清空
    assert.equal(mergeValues("bookmarks:bd45", remoteOld, "[]", BASE_NOW, BASE_NOW + 2000), "[]");
    // 本机 [] 但时间戳更旧（过期空值）→ 不能吞掉远端较新的书签
    assert.equal(mergeValues("bookmarks:bd45", "[]", remoteOld, BASE_NOW - 500, BASE_NOW), remoteOld);
  });

  check("v2.4.0 同步修复 P2-2 双设备模拟：A 删除（墓碑）→ B 拉取后也变删除，两端收敛且不再反复上传", () => {
    const alive = JSON.stringify([{ page: 11, createdAt: "2026-12-01T00:00:00.000Z" }]);
    // A 删除：applyBookmarkList 把页 11 写成墓碑
    const deleted = applyBookmarkList(alive, [], BASE_NOW);
    const aInit = { value: deleted, ts: BASE_NOW };
    const bInit = { value: alive, ts: BASE_NOW - 1000 };
    const { a, b, uploads } = runTwoDeviceRounds("bookmarks:doc-a", aInit, bInit, 6);
    assert.equal(uploads, 2);
    assert.equal(a.value, b.value);
    assert.deepEqual(aliveBookmarkPages(b.value), [], "B 侧已删除");
    assert.equal(simulatePull({ id: "bookmarks:doc-a" }, a, b), null);
  });

  check("v2.4.0 同步修复 P2-2 applyBookmarkList：删除写 deletedAt 墓碑、重复保存不改写墓碑、重新收藏去掉墓碑", () => {
    const prev = JSON.stringify([
      { page: 11, createdAt: "2026-12-01T00:00:00.000Z" },
      { page: 12, createdAt: "2026-12-02T00:00:00.000Z" },
    ]);
    const afterDelete = applyBookmarkList(prev, [{ page: 12, createdAt: "2026-12-02T00:00:00.000Z" }], BASE_NOW);
    const items = JSON.parse(afterDelete);
    assert.deepEqual(items, [
      { page: 11, createdAt: "2026-12-01T00:00:00.000Z", deletedAt: BASE_NOW },
      { page: 12, createdAt: "2026-12-02T00:00:00.000Z" },
    ]);
    assert.deepEqual(aliveBookmarkPages(afterDelete), [12]);
    // 再保存一次同样的列表（更晚的时间）不会改写已有墓碑
    assert.equal(
      applyBookmarkList(afterDelete, [{ page: 12, createdAt: "2026-12-02T00:00:00.000Z" }], BASE_NOW + 5000),
      afterDelete,
    );
    // 重新收藏页 11：去掉墓碑，createdAt 用新值
    const reAdd = applyBookmarkList(
      afterDelete,
      [
        { page: 11, createdAt: "2027-01-02T00:00:00.000Z" },
        { page: 12, createdAt: "2026-12-02T00:00:00.000Z" },
      ],
      BASE_NOW + 9000,
    );
    assert.deepEqual(JSON.parse(reAdd), [
      { page: 11, createdAt: "2027-01-02T00:00:00.000Z" },
      { page: 12, createdAt: "2026-12-02T00:00:00.000Z" },
    ]);
    assert.deepEqual(aliveBookmarkPages(reAdd), [11, 12]);
  });

  check("v2.4.0 同步修复 P2-2 canonicalBookmarksFromNative：原生侧删掉的页码记墓碑（deletedAt=原生更新时间），既有墓碑保留、原生重加则复活", () => {
    const existing = JSON.stringify([
      { page: 9, createdAt: "2026-11-01T00:00:00.000Z", deletedAt: BASE_NOW - 100 },
      { page: 10, createdAt: "2026-11-02T00:00:00.000Z" },
      { page: 11, createdAt: "2026-11-03T00:00:00.000Z" },
    ]);
    const canonical = canonicalBookmarksFromNative(JSON.stringify([10]), existing, BASE_NOW);
    const items = JSON.parse(canonical);
    assert.deepEqual(items.map((item) => item.page), [9, 10, 11]);
    assert.equal(items[0].deletedAt, BASE_NOW - 100, "既有墓碑保留原删除时刻");
    assert.equal(items[1].deletedAt, undefined, "原生仍在的页码存活");
    assert.equal(items[1].createdAt, "2026-11-02T00:00:00.000Z");
    assert.equal(items[2].deletedAt, BASE_NOW, "原生消失的页码写成墓碑");
    assert.equal(items[2].createdAt, "2026-11-03T00:00:00.000Z");
    assert.deepEqual(aliveBookmarkPages(canonical), [10]);
    // 原生重新收藏 11：墓碑消失、沿用旧 createdAt
    const reAdded = canonicalBookmarksFromNative(JSON.stringify([10, 11]), canonical, BASE_NOW + 1000);
    assert.deepEqual(aliveBookmarkPages(reAdded), [10, 11]);
    // 旧版纯页码数组（无 createdAt）也能解析
    assert.deepEqual(aliveBookmarkPages("[3,1,2]"), [1, 2, 3]);
  });

  // ---------------------------------------------------------------------------
  // 专注记录：并集 + 确定性排序（同一 id 内容不同时也能收敛）
  // ---------------------------------------------------------------------------
  check("v2.4.0 同步修复 mergeFocusSessions：按 id 并集、时间排序带内容兜底，同 id 内容不同时结果仍与参数顺序无关", () => {
    const a = JSON.stringify([
      { id: "s-2", startedAt: "2027-01-01T01:00:00.000Z", endedAt: "2027-01-01T01:30:00.000Z", minutes: 30 },
      { id: "dup", startedAt: "2027-01-01T00:00:00.000Z", minutes: 10 },
    ]);
    const b = JSON.stringify([
      { id: "s-1", startedAt: "2026-12-31T23:00:00.000Z", endedAt: "2026-12-31T23:25:00.000Z", minutes: 25 },
      { id: "dup", startedAt: "2027-01-01T00:00:00.000Z", minutes: 20 },
    ]);
    const ab = mergeFocusSessions(a, b);
    const ba = mergeFocusSessions(b, a);
    assert.equal(ab, ba);
    assert.equal(mergeFocusSessions(ab, ab), ab);
    const items = JSON.parse(ab);
    assert.deepEqual(items.map((item) => item.id), ["s-1", "dup", "s-2"]);
    const dup = items.find((item) => item.id === "dup");
    assert.equal(dup.minutes, 20, "同 id 冲突取字典序较大的一份（确定性）");
  });

  check("v2.4.0 同步修复 mergeValues：非合并型 id 仍返回 null 走时间戳 LWW，bookmarks: 前缀按书签合并", () => {
    assert.equal(mergeValues("timetable", "{}", "{}"), null);
    assert.equal(mergeValues("rss-feeds", "[]", "[]"), null);
    assert.equal(mergeValues("pen-box", "{}", "{}"), null);
    const merged = mergeValues(
      "bookmarks:doc-x",
      JSON.stringify([{ page: 1, createdAt: "2026-12-01T00:00:00.000Z" }]),
      JSON.stringify([{ page: 2, createdAt: "2026-12-02T00:00:00.000Z" }]),
    );
    assert.deepEqual(aliveBookmarkPages(merged), [1, 2]);
    assert.equal(mergeValues("bookmarks:doc-x", "not-json", "[]"), null);
  });
}
