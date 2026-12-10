export interface Settings {
  /** IANA time zone for local dates, ids and the day split. */
  tz: string;
  /** IANA time zone of the board's clock, used to read the time in a default `TpvBoard_…` filename. */
  deviceTz: string;
  /** Share (0..1) of an earlier save's objects a save must contain to continue its board. */
  continueShare: number;
  /** Drawing gap in minutes that starts a new lesson. */
  lessonGapMin: number;
  splitOnName: boolean;
  splitOnDate: boolean;
  /** Pause in minutes that makes a chapter marker. */
  chapterGapMin: number;
  /** Ignore inbox files modified more recently than this many seconds. */
  settleSec: number;
  /** Minutes after which a file that still fails to parse is reported as broken. */
  parseGiveupMin: number;
}

export const DEFAULT_SETTINGS: Settings = {
  tz: "Europe/Vienna",
  deviceTz: "UTC",
  continueShare: 0.5,
  lessonGapMin: 30,
  splitOnName: true,
  splitOnDate: true,
  chapterGapMin: 2,
  settleSec: 10,
  parseGiveupMin: 10,
};
