/**
 * 课程级「上次阅读的教材」记忆（纯 localStorage，不上传、不参与同步）。
 *
 * 用途：首页「今日下节课」/ 课表「上课」跳到课程工作区时，自动把这本书重新打开，
 * 回到上次读到的那一页（页码仍由 `noteforge:reader-page:<docId>` 负责）。
 *
 * 只记录「最近一次真正打开过的文档」，删除文档后读取会由调用方按当前课程文档
 * 列表做存在性校验，查不到就退化为只进课程文件夹。
 */

const KEY_PREFIX = "noteforge:last-doc:";

import { reportUserStateWrite } from "./userStateBus.ts";

export function lastReadDocKey(courseId: string): string {
  return `${KEY_PREFIX}${courseId}`;
}

export function rememberLastReadDoc(
  courseId: string | null | undefined,
  docId: string | null | undefined,
): void {
  if (!courseId || !docId) return;
  try {
    const key = lastReadDocKey(courseId);
    if (localStorage.getItem(key) === docId) return;
    localStorage.setItem(key, docId);
    reportUserStateWrite(`last-doc:${courseId}`);
  } catch {
    // localStorage 不可用时只是失去「回到上次教材」的便利，不影响阅读本身
  }
}

export function loadLastReadDocId(courseId: string | null | undefined): string | null {
  if (!courseId) return null;
  try {
    const raw = localStorage.getItem(lastReadDocKey(courseId));
    const trimmed = raw?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function forgetLastReadDoc(courseId: string | null | undefined): void {
  if (!courseId) return;
  try {
    localStorage.removeItem(lastReadDocKey(courseId));
  } catch {
    // ignore
  }
}
