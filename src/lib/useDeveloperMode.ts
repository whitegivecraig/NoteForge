import { useEffect, useState } from "react";
import {
  DEVELOPER_MODE_EVENT,
  DEVELOPER_MODE_STORAGE_KEY,
  readDeveloperMode,
} from "./developerMode";

/**
 * 订阅本机 Developer 模式开关：本窗口内由 `saveDeveloperMode()` 派发自定义事件同步，
 * 其它窗口通过 `storage` 事件同步。默认 false（默认学习模式）。
 */
export function useDeveloperMode(): boolean {
  const [developer, setDeveloper] = useState<boolean>(() => readDeveloperMode());

  useEffect(() => {
    const sync = () => setDeveloper(readDeveloperMode());
    const onStorage = (event: StorageEvent) => {
      if (event.key === DEVELOPER_MODE_STORAGE_KEY || event.key === null) sync();
    };
    window.addEventListener(DEVELOPER_MODE_EVENT, sync);
    window.addEventListener("storage", onStorage);
    sync();
    return () => {
      window.removeEventListener(DEVELOPER_MODE_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return developer;
}
