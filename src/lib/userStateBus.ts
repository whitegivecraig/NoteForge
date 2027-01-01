/**
 * 用户状态写入通知总线（零依赖）。
 * 各本地存储模块（高频生词 / RSS / 学习 Web 书签 / 笔盒 / 文档书签与页码）写完
 * localStorage 后只调用 reportUserStateWrite；真正落 SQLite + sync-v2 的逻辑由
 * userStateSync.ts 订阅并执行，避免纯逻辑模块直接依赖 Tauri api。
 */

export const USER_STATE_CHANGED_EVENT = "nf-user-state-changed";

export interface UserStateWriteOptions {
  debounceMs?: number;
  now?: number;
}

type UserStateWriteListener = (id: string, options?: UserStateWriteOptions) => void;

const listeners = new Set<UserStateWriteListener>();

export function onUserStateWrite(listener: UserStateWriteListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function reportUserStateWrite(id: string, options?: UserStateWriteOptions): void {
  if (!id) return;
  for (const listener of listeners) {
    try {
      listener(id, options);
    } catch {
      // ignore listener errors
    }
  }
}
