/**
 * v1.1.1 双击删除键快捷删除 — pure state machine shared by list items that
 * already use a two-step delete confirmation (trash icon → confirm bar).
 *
 * First click on the trash button arms the confirmation state; a second click
 * on the same button within DOUBLE_CONFIRM_WINDOW_MS confirms and deletes
 * directly, so the pointer never has to travel to a separate 「确认删除」 button.
 * The explicit confirm button and the recycle bin stay available as fallbacks.
 */
export const DOUBLE_CONFIRM_WINDOW_MS = 2000;

export interface ConfirmArm {
  id: string;
  at: number;
}

export type ConfirmStep =
  | { action: "arm"; state: ConfirmArm }
  | { action: "confirm"; state: null };

/** Advances the arm/confirm state for one click at `now` (ms epoch). */
export function nextConfirmState(
  current: ConfirmArm | null,
  id: string,
  now: number,
  windowMs: number = DOUBLE_CONFIRM_WINDOW_MS,
): ConfirmStep {
  if (current && current.id === id && now >= current.at && now - current.at <= windowMs) {
    return { action: "confirm", state: null };
  }
  return { action: "arm", state: { id, at: now } };
}