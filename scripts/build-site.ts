// Usage: node scripts/build-site.ts --store <dir> --out <dir> [--inbox <dir>] [--hidden <file>] [--app <web-dist>]
//          [--tz Europe/Vienna] [--continue-share 0.5] [--lesson-gap-min 30] [--split-on-name true] [--split-on-date true]
//          [--chapter-gap-min 2] [--settle-sec 10] [--parse-giveup-min 10]
// Settings come from the BOARD_* environment variables; a flag of the same meaning overrides its variable.
// Exit codes: 0 done (bad uploads are logged, not fatal), 1 store/site/inbox unusable, 2 bad arguments or settings.
import { parseArgs } from "node:util";
import { buildSite, BuildSetupError } from "../src/archive/build.ts";
import { ConfigError, loadSettings } from "../src/archive/config.ts";
import { consoleLog } from "../src/archive/log.ts";
import type { Settings } from "../src/model/settings.ts";

const USAGE =
  "usage: build-site --store <dir> --out <dir> [--inbox <dir>] [--hidden <file>] [--app <dir>]\n" +
  "  settings (override BOARD_* variables): --tz --device-tz --continue-share --lesson-gap-min --split-on-name --split-on-date\n" +
  "                                         --chapter-gap-min --settle-sec --parse-giveup-min";

const FLAGS: Record<string, keyof Settings> = {
  tz: "tz",
  "device-tz": "deviceTz",
  "continue-share": "continueShare",
  "lesson-gap-min": "lessonGapMin",
  "split-on-name": "splitOnName",
  "split-on-date": "splitOnDate",
  "chapter-gap-min": "chapterGapMin",
  "settle-sec": "settleSec",
  "parse-giveup-min": "parseGiveupMin",
};

let values;
try {
  ({ values } = parseArgs({
    options: {
      inbox: { type: "string" },
      store: { type: "string" },
      out: { type: "string" },
      hidden: { type: "string" },
      app: { type: "string" },
      ...Object.fromEntries(Object.keys(FLAGS).map((f) => [f, { type: "string" as const }])),
      help: { type: "boolean", short: "h" },
    },
    strict: true,
  }));
} catch (error) {
  console.error(`${(error as Error).message}\n${USAGE}`);
  process.exit(2);
}
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (values.store === undefined || values.out === undefined) {
  console.error(USAGE);
  process.exit(2);
}

// Settings are checked before anything is read or written.
const overrides: Record<string, unknown> = {};
for (const [flag, key] of Object.entries(FLAGS)) {
  const value = (values as Record<string, unknown>)[flag];
  if (value !== undefined) overrides[key] = value;
}
let settings: Settings;
try {
  settings = loadSettings(process.env, overrides as Partial<Settings>);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(`error: ${error.message}`);
  process.exit(2);
}

try {
  const summary = await buildSite({
    inbox: values.inbox,
    store: values.store,
    out: values.out,
    hidden: values.hidden,
    app: values.app,
    settings,
    now: Date.now(),
    log: consoleLog,
  });
  // Quiet when nothing happened, so a once-a-minute timer does not flood the journal.
  if (summary.changed || summary.failed.length > 0) {
    console.log(
      `build: ${summary.stored.length} stored, ${summary.rebuilt.length} class(es) rebuilt, ${summary.removed.length} removed, ` +
        `${summary.failed.length} failed, ${summary.classes} class(es), ${summary.lessons} lesson(s)`,
    );
  }
} catch (error) {
  if (error instanceof BuildSetupError) {
    console.error(`error: ${error.message}`);
  } else {
    console.error(`error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  }
  process.exit(1);
}
