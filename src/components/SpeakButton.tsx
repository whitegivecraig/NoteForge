// 轻量离线朗读按钮（v1.2 · SG-12）：一个图标按钮接 `src/lib/tts.ts`。
// 设计约束：
// - 不抛错：没有语音引擎 / 没有语音包时按钮变成「喇叭划掉」并弹出说明气泡，
//   而不是静默失败（平板上 hover 提示看不到，所以用 3 秒自动消失的浮层）；
// - 正在朗读时再点一次就停止；换文本、组件卸载都会停掉自己发起的那一次；
// - 统一 stopPropagation，避免点小喇叭顺带触发卡片翻面 / 打开编辑。
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { isTtsAvailable, isTtsSpeaking, speakText, stopSpeaking } from "../lib/tts";
import { SpeakerIcon, SpeakerOffIcon } from "./Icons";

interface SpeakButtonProps {
  /** 待朗读的 Markdown / 纯文本；空文本时按钮不可用。 */
  text: string;
  /** 显式语言（`zh-CN` / `en-US`）；省略时按文本内容自动判断。 */
  lang?: string;
  /** 无障碍名称，例如「朗读单词 abandon」。 */
  label?: string;
  /** 覆盖按钮样式，默认复用 `icon-btn`。 */
  className?: string;
}

export function SpeakButton({ text, lang, label = "朗读", className }: SpeakButtonProps) {
  const [supported, setSupported] = useState<boolean>(() => isTtsAvailable());
  const [speaking, setSpeaking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeRight, setNoticeRight] = useState(false);
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const startedRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);
  const plain = (text ?? "").trim();

  const showNotice = useCallback((message: string) => {
    // 喇叭按钮常挂在卡片右上角：右侧放不下 15rem 宽的气泡时改为右对齐，避免提示被视口裁掉。
    const rect = rootRef.current?.getBoundingClientRect();
    if (rect) setNoticeRight(rect.left + 240 > window.innerWidth);
    setNotice(message);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 3200);
  }, []);

  // 语音合成可用性：优先使用原生桥（Android TTS）；Web Speech 引擎可能在首屏之后才枚举出语音包。
  useEffect(() => {
    setSupported(isTtsAvailable());
    if (typeof window === "undefined" || !window.speechSynthesis) {
      return;
    }
    const synth = window.speechSynthesis;
    const refresh = () => setSupported(isTtsAvailable());
    synth.addEventListener("voiceschanged", refresh);
    return () => synth.removeEventListener("voiceschanged", refresh);
  }, []);

  // 队列播完后把「正在朗读」退回常态（兼容原生 Android TTS 与 Web speechSynthesis）。
  useEffect(() => {
    if (!speaking) return;
    const tick = () => {
      if (!isTtsSpeaking()) {
        setSpeaking(false);
        startedRef.current = false;
      }
    };
    const id = window.setInterval(tick, 400);
    return () => window.clearInterval(id);
  }, [speaking]);

  // 文本变了（翻面、切词）就停掉旧朗读，避免把上一张卡读到底。
  useEffect(() => {
    if (!startedRef.current) return;
    stopSpeaking();
    startedRef.current = false;
    setSpeaking(false);
  }, [plain]);

  useEffect(
    () => () => {
      if (startedRef.current) stopSpeaking();
      startedRef.current = false;
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    },
    [],
  );

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (speaking) {
      stopSpeaking();
      startedRef.current = false;
      setSpeaking(false);
      return;
    }
    if (!supported) {
      showNotice("当前环境不支持离线朗读：需要系统提供语音合成能力");
      return;
    }
    if (!plain) {
      showNotice("这段内容没有可朗读的文字");
      return;
    }
    const result = speakText(plain, lang);
    if (!result.ok) {
      showNotice(
        result.reason === "no-voice"
          ? "系统还没装离线语音包：到系统设置里安装中 / 英文语音后再试"
          : result.reason === "empty"
            ? "这段内容没有可朗读的文字"
            : "朗读没有启动成功，请再点一次",
      );
      return;
    }
    startedRef.current = true;
    setSpeaking(true);
  };

  const title = speaking
    ? "点击停止朗读"
    : supported
      ? plain
        ? "朗读"
        : "没有可朗读的文字"
      : "当前环境不支持离线朗读";

  return (
    <span ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        aria-label={speaking ? `${label}（正在朗读，点击停止）` : label}
        aria-pressed={speaking}
        data-tts-state={speaking ? "speaking" : supported ? "idle" : "unsupported"}
        data-tts-lang={lang ?? ""}
        title={title}
        onClick={handleClick}
        className={`${className ?? "icon-btn"} ${speaking ? "!text-ocean-600" : ""} ${
          supported ? "" : "opacity-45"
        }`}
      >
        {supported ? <SpeakerIcon className="h-4 w-4" /> : <SpeakerOffIcon className="h-4 w-4" />}
      </button>
      {notice && (
        <span
          role="status"
          className={`absolute top-full z-40 mt-1 w-max max-w-[15rem] rounded-lg bg-ink-900/90 px-2 py-1 text-meta font-normal leading-snug text-paper-50 shadow-lg ${
            noticeRight ? "right-0" : "left-0"
          }`}
        >
          {notice}
        </span>
      )}
    </span>
  );
}
