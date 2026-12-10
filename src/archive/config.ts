import { createHash } from "node:crypto";
import { DEFAULT_SETTINGS, type Settings } from "../model/settings.ts";

export class ConfigError extends Error {
  readonly variable: string;
  readonly value: unknown;
  constructor(variable: string, value: unknown, why: string) {
    super(`invalid ${variable}=${JSON.stringify(value)}: ${why}`);
    this.name = "ConfigError";
    this.variable = variable;
    this.value = value;
  }
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

function parseNumber(name: string, raw: unknown, min: number, max: number, minExclusive: boolean): number {
  let n: number;
  if (typeof raw === "number") n = raw;
  else if (typeof raw === "string" && NUMBER.test(raw.trim())) n = Number(raw.trim());
  else throw new ConfigError(name, raw, "not a number");
  if (!Number.isFinite(n)) throw new ConfigError(name, raw, "not a finite number");
  if (n < min || n > max || (minExclusive && n === min)) {
    const lo = minExclusive ? `> ${min}` : `>= ${min}`;
    throw new ConfigError(name, raw, max === Infinity ? `must be ${lo}` : `must be ${lo} and <= ${max}`);
  }
  return n;
}

function parseBool(name: string, raw: unknown): boolean {
  if (typeof raw === "boolean") return raw;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new ConfigError(name, raw, "must be true or false");
}

function parseTz(name: string, raw: unknown): string {
  if (typeof raw !== "string" || raw.trim() === "") throw new ConfigError(name, raw, "not a time zone");
  try {
    new Intl.DateTimeFormat("en", { timeZone: raw });
  } catch {
    throw new ConfigError(name, raw, "unknown time zone");
  }
  return raw;
}

interface Field {
  key: keyof Settings;
  env: string;
  parse: (name: string, raw: unknown) => unknown;
}

const FIELDS: Field[] = [
  { key: "tz", env: "BOARD_TZ", parse: parseTz },
  { key: "deviceTz", env: "BOARD_DEVICE_TZ", parse: parseTz },
  { key: "continueShare", env: "BOARD_CONTINUE_SHARE", parse: (n, r) => parseNumber(n, r, 0, 1, false) },
  { key: "lessonGapMin", env: "BOARD_LESSON_GAP_MIN", parse: (n, r) => parseNumber(n, r, 0, Infinity, true) },
  { key: "splitOnName", env: "BOARD_SPLIT_ON_NAME", parse: parseBool },
  { key: "splitOnDate", env: "BOARD_SPLIT_ON_DATE", parse: parseBool },
  { key: "chapterGapMin", env: "BOARD_CHAPTER_GAP_MIN", parse: (n, r) => parseNumber(n, r, 0, Infinity, true) },
  { key: "settleSec", env: "BOARD_SETTLE_SEC", parse: (n, r) => parseNumber(n, r, 0, Infinity, false) },
  { key: "parseGiveupMin", env: "BOARD_PARSE_GIVEUP_MIN", parse: (n, r) => parseNumber(n, r, 0, Infinity, true) },
];

/**
 * Effective settings: defaults, then the BOARD_* variables of `env`, then `overrides`.
 * An invalid value throws a ConfigError naming the variable and the value. Nothing is silently defaulted.
 */
export function loadSettings(env: Record<string, string | undefined>, overrides: Partial<Settings> = {}): Settings {
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const f of FIELDS) {
    const fromEnv = env[f.env];
    if (fromEnv !== undefined) out[f.key] = f.parse(f.env, fromEnv);
    const o = overrides[f.key];
    if (o !== undefined) out[f.key] = f.parse(f.env, o);
  }
  return out as unknown as Settings;
}

/** Settings that change the generated data; `settleSec` and `parseGiveupMin` only steer ingest and are left out. */
const OUTPUT_KEYS: Array<keyof Settings> = [
  "tz",
  "deviceTz",
  "continueShare",
  "lessonGapMin",
  "splitOnName",
  "splitOnDate",
  "chapterGapMin",
];

/** Stable hash of the output-relevant settings; the catalog's version check includes it. */
export function settingsHash(s: Settings): string {
  const sorted: Record<string, unknown> = {};
  for (const k of [...OUTPUT_KEYS].sort()) sorted[k] = s[k];
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}
