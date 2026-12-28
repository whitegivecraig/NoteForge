import { useCallback, useEffect, useRef, useState } from "react";
import {
  DOUBLE_CONFIRM_WINDOW_MS,
  nextConfirmState,
  type ConfirmArm,
} from "./confirmDelete";

export interface DoubleConfirmDelete {
  /** Item id currently showing its confirmation state (null = none). */
  confirmingId: string | null;
  /** Explicit setter (cancel, switching items, clearing after delete). */
  setConfirmingId: (id: string | null) => void;
  /**
   * Handler for the per-item trash button: first click arms the confirmation
   * state, a second click on the same item within the window fires onConfirm.
   */
  requestDelete: (id: string) => void;
}

/**
 * v1.1.1 双击删除键快捷删除 hook — see src/lib/confirmDelete.ts for the rule.
 * `onConfirm` is read through a ref so callers can pass an inline closure over
 * the latest list without re-creating the handler.
 */
export function useDoubleConfirmDelete(
  onConfirm: (id: string) => void,
  windowMs: number = DOUBLE_CONFIRM_WINDOW_MS,
): DoubleConfirmDelete {
  const [confirmingId, setConfirmingIdState] = useState<string | null>(null);
  const armRef = useRef<ConfirmArm | null>(null);
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  const setConfirmingId = useCallback((id: string | null) => {
    armRef.current = null;
    setConfirmingIdState(id);
  }, []);

  const requestDelete = useCallback(
    (id: string) => {
      const step = nextConfirmState(armRef.current, id, Date.now(), windowMs);
      if (step.action === "confirm") {
        armRef.current = null;
        setConfirmingIdState(null);
        onConfirmRef.current(id);
        return;
      }
      armRef.current = step.state;
      setConfirmingIdState(id);
    },
    [windowMs],
  );

  useEffect(
    () => () => {
      armRef.current = null;
    },
    [],
  );

  return { confirmingId, setConfirmingId, requestDelete };
}