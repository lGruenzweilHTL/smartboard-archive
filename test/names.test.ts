import { test } from "node:test";
import assert from "node:assert/strict";
import { formatLocal, idFromTime, isBoardName, parseSaveName } from "../src/archive/names.ts";

test("parses the board's save filename into an ID and local time", () => {
  assert.deepEqual(parseSaveName("TpvBoard_2026_12_04_10_44_07.twb"), {
    id: "2026-12-04_104407",
    savedAt: "2026-12-04T10:44:07",
  });
});

test("keeps the hash suffix of a renamed duplicate in the ID", () => {
  assert.deepEqual(parseSaveName("TpvBoard_2026_12_04_10_44_07_a1b2c3d4.twb"), {
    id: "2026-12-04_104407-a1b2c3d4",
    savedAt: "2026-12-04T10:44:07",
  });
});

test("rejects names that do not follow the board's pattern", () => {
  for (const name of [
    "board.twb",
    "TpvBoard_2026_12_04_10_44.twb",
    "TpvBoard_2026_13_04_10_44_07.twb",
    "TpvBoard_2026_12_04_25_44_07.twb",
    "TpvBoard_2026_12_04_10_44_07.pdf",
    "xTpvBoard_2026_12_04_10_44_07.twb",
  ]) {
    assert.equal(parseSaveName(name), null, name);
  }
});

test("fallback ID comes from a stroke time in the given time zone", () => {
  // 2026-12-04T10:41:33Z is 11:41:33 in Vienna (CET)
  assert.deepEqual(idFromTime(Date.UTC(2026, 11, 4, 10, 41, 33), "Europe/Vienna"), {
    id: "2026-12-04_114133",
    savedAt: "2026-12-04T11:41:33",
  });
  // summer time: CEST is UTC+2
  assert.equal(idFromTime(Date.UTC(2026, 6, 1, 8, 0, 0), "Europe/Vienna").id, "2026-07-01_100000");
});

test("formats a time as local date and hh:mm", () => {
  assert.deepEqual(formatLocal(Date.UTC(2026, 11, 4, 9, 20, 52), "Europe/Vienna"), {
    date: "2026-12-04",
    time: "10:20",
  });
});

test("board names are lowercase letters, digits and dashes", () => {
  assert.ok(isBoardName("r204"));
  assert.ok(isBoardName("physik-1"));
  for (const bad of ["", "R204", "r 204", "../x", ".hidden", "-x", "a_b"]) {
    assert.equal(isBoardName(bad), false, bad);
  }
});
