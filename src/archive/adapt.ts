/** Parser output + save metadata → the model's input. */
import type { InSave, InShape, InStroke } from "../model/input.ts";
import type { TwbDocument } from "../twb/parse.ts";
import { defaultNameTime, isDefaultName, typedName } from "./names.ts";

export interface SaveMeta {
  /** File stem in `store/<class>/`; the save's ID. */
  stem: string;
  /** Modification time as received (from `<stem>.meta.json`), Unix ms. */
  receivedMs: number;
  /** Time zone of the board clock, for default filenames. */
  deviceTz: string;
}

/**
 * Save ID is the stem. Title is the typed name (the stem without ingest's hash suffix), null for default names.
 * Save time comes from a default name (local time in `tz`), else the time the file was received.
 */
export function adaptTwb(doc: TwbDocument, meta: SaveMeta): InSave {
  const strokes: InStroke[] = doc.strokes
    .filter((s) => !s.deleted)
    .map((s) => ({
      page: s.page,
      color: s.color,
      width: s.width,
      createdAt: s.createdAt.getTime(),
      local: s.local,
      matrix: s.matrix,
    }));
  const shapes: InShape[] = doc.shapes.map((s) => {
    const pts = s.outline.flat();
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return {
      type: s.type,
      params: s.params,
      color: s.color,
      width: s.width,
      page: s.page,
      createdAt: s.createdAt.getTime(),
      matrix: s.matrix,
      bbox: pts.length === 0 ? [0, 0, 0, 0] : [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    };
  });
  return {
    id: meta.stem,
    title: isDefaultName(meta.stem) ? null : typedName(meta.stem),
    at: defaultNameTime(meta.stem, meta.deviceTz) ?? meta.receivedMs,
    pages: doc.pages.map((p) => ({ color: p.background, hasBackgroundImage: p.backgroundImage !== null })),
    strokes,
    shapes,
    warnings: doc.warnings,
  };
}
