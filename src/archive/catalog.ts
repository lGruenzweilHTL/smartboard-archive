/** Turns per-board metadata into what the site shows: version groups, hidden boards, neighbours. */

/** Bump when the generated files of a board change; every board is re-rendered on the next run. */
export const RENDERER_VERSION = 1;

/** Contents of `site/b/<board>/<id>/meta.json`. */
export interface BoardMeta {
  board: string;
  id: string;
  /** Filename in `store/<board>/`. */
  file: string;
  /** Local wall-clock time, `YYYY-MM-DDTHH:mm:ss`. */
  savedAt: string;
  /** First and last stroke, Unix ms; null for a board without strokes. */
  drawnFrom: number | null;
  drawnTo: number | null;
  /** Size of the rendered board (SVG viewBox), for `<img width height>`. */
  width: number;
  height: number;
  /** Visible (not erased) strokes. */
  strokes: number;
  sha256: string;
  renderer: number;
  warnings: string[];
  /** Older saves of the same session, newest first. Empty for an older save itself. */
  versions: string[];
  /** For an older save: the ID of the newest save of its session. */
  latest?: string;
}

export interface Catalog {
  /** Every board that is not hidden, with `versions` and `latest` filled in. */
  boards: BoardMeta[];
  /** What the index lists: newest save of each session, with strokes, newest first. */
  index: BoardMeta[];
  /** Previous and next index entry with the same board name, for board pages. */
  neighbours(meta: BoardMeta): { prev?: BoardMeta; next?: BoardMeta };
}

export type HiddenList = (board: string, id: string) => boolean;

/**
 * Parses `hidden.txt`: one entry per line, `<board>/<id>`, a bare `<id>` (any board) or a bare `<board>` (all of it).
 * Blank lines and `#` comments are ignored.
 */
export function parseHidden(text: string): HiddenList {
  const entries = new Set(
    text
      .split("\n")
      .map((line) => line.replace(/#.*/, "").trim())
      .filter((line) => line !== ""),
  );
  return (board, id) => entries.has(`${board}/${id}`) || entries.has(id) || entries.has(board);
}

export function buildCatalog(all: readonly BoardMeta[], hidden: HiddenList): Catalog {
  const boards = all
    .filter((m) => !hidden(m.board, m.id))
    .map((m): BoardMeta => ({ ...m, versions: [], latest: undefined }));

  // Saves of one session share the time of their first stroke.
  const sessions = new Map<string, BoardMeta[]>();
  for (const meta of boards) {
    const key = meta.drawnFrom === null ? `${meta.board}/${meta.id}` : `${meta.board}@${meta.drawnFrom}`;
    const group = sessions.get(key) ?? [];
    group.push(meta);
    sessions.set(key, group);
  }
  const heads: BoardMeta[] = [];
  for (const group of sessions.values()) {
    group.sort(newestFirst);
    const [head, ...older] = group as [BoardMeta, ...BoardMeta[]];
    head.versions = older.map((m) => m.id);
    for (const m of older) m.latest = head.id;
    heads.push(head);
  }

  const index = heads.filter((m) => m.strokes > 0).sort(newestFirst);
  const byBoard = new Map<string, BoardMeta[]>();
  for (const meta of index) {
    const list = byBoard.get(meta.board) ?? [];
    list.push(meta);
    byBoard.set(meta.board, list);
  }

  return {
    boards: boards.sort(newestFirst),
    index,
    neighbours(meta) {
      const list = byBoard.get(meta.board) ?? [];
      const headId = meta.latest ?? meta.id;
      const i = list.findIndex((m) => m.id === headId);
      if (i === -1) return {};
      // `list` is newest first: "previous" is older.
      return { prev: list[i + 1], next: list[i - 1] };
    },
  };
}

function newestFirst(a: BoardMeta, b: BoardMeta): number {
  return b.savedAt.localeCompare(a.savedAt) || b.id.localeCompare(a.id) || a.board.localeCompare(b.board);
}
