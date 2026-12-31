import { useEffect, useState } from "react";
import {
  LEARNING_LANGUAGE_EVENT,
  LEARNING_LANGUAGE_STORAGE_KEY,
  readLearningLanguage,
  type LearningLanguageId,
} from "./learningLanguage";

/**
 * 订阅本机「学习语种」偏好：本窗口内由 `saveLearningLanguage()` 派发自定义事件同步，
 * 其它窗口通过 `storage` 事件同步。默认 `en`。
 */
export function useLearningLanguage(): LearningLanguageId {
  const [language, setLanguage] = useState<LearningLanguageId>(() => readLearningLanguage());

  useEffect(() => {
    const sync = () => setLanguage(readLearningLanguage());
    const onStorage = (event: StorageEvent) => {
      if (event.key === LEARNING_LANGUAGE_STORAGE_KEY || event.key === null) sync();
    };
    window.addEventListener(LEARNING_LANGUAGE_EVENT, sync);
    window.addEventListener("storage", onStorage);
    sync();
    return () => {
      window.removeEventListener(LEARNING_LANGUAGE_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return language;
}
