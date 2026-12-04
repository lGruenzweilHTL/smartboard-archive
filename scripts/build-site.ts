// Usage: node scripts/build-site.ts --store <dir> --out <dir> [--inbox <dir>] [--hidden <file>] [--tz <zone>]
// Exit codes: 0 done (bad uploads are logged, not fatal), 1 store/site/inbox unusable, 2 bad arguments.
import { parseArgs } from "node:util";
import { buildSite, BuildSetupError } from "../src/archive/build.ts";
import { consoleLog } from "../src/archive/log.ts";

const USAGE = "usage: build-site --store <dir> --out <dir> [--inbox <dir>] [--hidden <file>] [--tz Europe/Vienna]";

let values;
try {
  ({ values } = parseArgs({
    options: {
      inbox: { type: "string" },
      store: { type: "string" },
      out: { type: "string" },
      hidden: { type: "string" },
      tz: { type: "string", default: "Europe/Vienna" },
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
try {
  new Intl.DateTimeFormat("en", { timeZone: values.tz });
} catch {
  console.error(`unknown time zone: ${values.tz}`);
  process.exit(2);
}

try {
  const summary = await buildSite({
    inbox: values.inbox,
    store: values.store,
    out: values.out,
    hidden: values.hidden,
    tz: values.tz,
    now: Date.now(),
    log: consoleLog,
  });
  // Quiet when nothing happened, so a once-a-minute timer does not flood the journal.
  const changes = summary.stored.length + summary.rendered.length + summary.removed.length;
  if (changes > 0 || summary.failed.length > 0) {
    console.log(
      `build: ${summary.stored.length} stored, ${summary.rendered.length} rendered, ` +
        `${summary.removed.length} removed, ${summary.failed.length} failed, ${summary.boards} board(s) on the index`,
    );
  }
} catch (error) {
  if (!(error instanceof BuildSetupError)) throw error;
  console.error(`error: ${error.message}`);
  process.exit(1);
}
