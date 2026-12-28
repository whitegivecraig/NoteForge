/**
 * Older builds queued Harness task captures through `save_reader_clip`, which
 * also inserted an `image_crop` excerpt with a 「交给 Harness 整理」 caption.
 * Those rows are task screenshots, not excerpts the user saved deliberately;
 * the shelf dialog hides them (and reports how many were hidden) so they never
 * mix with real user excerpts. New captures use `save_harness_capture` and
 * never create an excerpt row at all.
 */
export const LEGACY_HARNESS_CAPTION_PREFIX = "交给 Harness 整理";

export function isLegacyHarnessCaptureText(contentText: string | null | undefined): boolean {
  return typeof contentText === "string" && contentText.trim().startsWith(LEGACY_HARNESS_CAPTION_PREFIX);
}