/**
 * v2.5.0 NF-037：局域网配对「连不上？一键自检」纯函数。
 * 输入桌面端服务状态或平板端客户端配置，输出逐项自检结果与下一步建议。
 * 不访问网络、不写库，qa/pure 可直接 import。
 */
export interface LanSelfCheckInput {
  side: "desktop" | "mobile";
  running?: boolean;
  urls?: string[];
  port?: number;
  pairingCode?: string | null;
  error?: string | null;
  clientUrl?: string;
  hasClientCode?: boolean;
  clientError?: string | null;
}

export interface LanSelfCheckStep {
  id: string;
  ok: boolean;
  title: string;
  detail: string;
}

export interface LanSelfCheckResult {
  ok: boolean;
  steps: LanSelfCheckStep[];
  summary: string;
}

function isLoopbackUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function diagnoseLanPairing(input: LanSelfCheckInput): LanSelfCheckResult {
  const steps: LanSelfCheckStep[] = [];
  if (input.side === "desktop") {
    const running = Boolean(input.running);
    steps.push({
      id: "running",
      ok: running,
      title: running ? "电脑端局域网同步已开启" : "电脑端局域网同步未开启",
      detail: running
        ? "服务已在本机监听，平板可以开始连接。"
        : "回到上方点「开启局域网同步」并确认风险提示；开启前平板一定连不上。",
    });
    const urls = (input.urls ?? []).filter((u) => typeof u === "string" && u.trim());
    const lanUrl = urls.find((u) => !isLoopbackUrl(u)) ?? "";
    steps.push({
      id: "lan-address",
      ok: Boolean(lanUrl),
      title: lanUrl ? "已检测到同一 Wi-Fi 可用的电脑地址" : "未检测到可给平板使用的局域网地址",
      detail: lanUrl
        ? `平板地址栏填：${lanUrl}`
        : "只看到本机回环地址或还没生成地址：确认电脑已连 Wi-Fi / 路由器，并允许 NoteForge 访问专用网络。",
    });
    const code = String(input.pairingCode ?? "").trim();
    const codeOk = /^\d{6}$/.test(code);
    steps.push({
      id: "pairing-code",
      ok: codeOk,
      title: codeOk ? "6 位配对码已生成" : "配对码尚未生成或格式异常",
      detail: codeOk
        ? "平板「密码 / 配对码」栏填电脑上显示的 6 位数字；若刚重置过配对码，平板需要重新输入一次。"
        : "点「重置配对码」重新生成 6 位数字后再让平板填写。",
    });
    const port = input.port ?? 8765;
    steps.push({
      id: "firewall",
      ok: true,
      title: "防火墙与网络排查建议",
      detail: `若以上都正常仍连不上：确认电脑和平板在同一 Wi-Fi（未开访客隔离），并在 Windows 防火墙允许 NoteForge 的专用网络入站或放行 TCP ${port}。`,
    });
  } else {
    const url = String(input.clientUrl ?? "").trim();
    let urlOk = false;
    let urlDetail = "先在地址栏填电脑上显示的地址，如 http://192.168.1.20:8765。";
    if (url) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          urlDetail = "地址需要以 http:// 开头（例如 http://192.168.1.20:8765）。";
        } else if (isLoopbackUrl(url)) {
          urlDetail = "不能填 127.0.0.1 / localhost：那是电脑自己，平板要填电脑的局域网 IP。";
        } else {
          urlOk = true;
          urlDetail = `当前地址：${url}`;
        }
      } catch {
        urlDetail = "地址格式不对：应类似 http://192.168.1.20:8765。";
      }
    }
    steps.push({
      id: "url",
      ok: urlOk,
      title: urlOk ? "电脑地址格式正确" : "电脑地址未填写或格式不对",
      detail: urlDetail,
    });
    const codeOk = Boolean(input.hasClientCode);
    steps.push({
      id: "pairing-code",
      ok: codeOk,
      title: codeOk ? "已保存配对码" : "还没填过 6 位配对码",
      detail: codeOk
        ? "配对码已持久化，电脑重启后无需重输；如果电脑点过「重置配对码」，需要在这里重新填一次。"
        : "在「电脑上显示的 6 位配对码」栏输入电脑端显示的配对码，再点「保存」。",
    });
    const clientError = String(input.clientError ?? "").trim();
    steps.push({
      id: "last-sync",
      ok: !clientError,
      title: clientError ? "上次同步报错" : "本机没有记录到同步错误",
      detail: clientError
        ? `上次失败原因：${clientError}`
        : "若一直转圈或没反应：确认电脑端「已开启」且手机 / 平板在同一 Wi-Fi，再点「搜索电脑」或手动核对地址。",
    });
    steps.push({
      id: "wifi",
      ok: true,
      title: "同一 Wi-Fi 与防火墙排查",
      detail: "确认两台设备连同一个路由器（不要用访客网络 / 手机热点隔离），并在电脑 Windows 防火墙允许 NoteForge 专用网络入站。",
    });
  }
  const ok = steps.every((step) => step.ok);
  const failed = steps.filter((step) => !step.ok);
  const summary = ok
    ? "自检通过：配置看起来没问题，可以直接再试一次连接。"
    : `发现 ${failed.length} 项需要处理：${failed.map((s) => s.title).join("；")}`;
  return { ok, steps, summary };
}
