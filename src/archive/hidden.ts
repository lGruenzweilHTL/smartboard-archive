/** `hidden.txt`: classes, lessons and saves that are left out of the site. */

export interface Hidden {
  /** `4bhif` hides a whole class. */
  class(cls: string): boolean;
  /** `4bhif/2026-12-04_1020` hides one lesson. */
  lesson(cls: string, lessonId: string): boolean;
  /** `4bhif/save:<stem>` leaves a save out before boards and lessons are built. */
  save(cls: string, stem: string): boolean;
  /** Entries that concern `cls`, sorted; part of the class's rebuild fingerprint. */
  entriesFor(cls: string): string[];
}

/** One entry per line; blank lines and `#` comments are ignored. */
export function parseHidden(text: string): Hidden {
  const entries = new Set(
    text
      .split("\n")
      .map((line) => line.replace(/#.*/, "").trim())
      .filter((line) => line !== ""),
  );
  return {
    class: (cls) => entries.has(cls),
    lesson: (cls, id) => entries.has(`${cls}/${id}`),
    save: (cls, stem) => entries.has(`${cls}/save:${stem}`),
    entriesFor: (cls) => [...entries].filter((e) => e === cls || e.startsWith(`${cls}/`)).sort(),
  };
}
