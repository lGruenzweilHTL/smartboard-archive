import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadSettings, settingsHash } from "../src/archive/config.ts";
import { DEFAULT_SETTINGS } from "../src/model/settings.ts";

test("defaults", () => {
  assert.deepEqual(loadSettings({}, {}), DEFAULT_SETTINGS);
  assert.deepEqual(DEFAULT_SETTINGS, {
    tz: "Europe/Vienna", deviceTz: "UTC", continueShare: 0.5, lessonGapMin: 30, splitOnName: true, splitOnDate: true,
    chapterGapMin: 2, settleSec: 10, parseGiveupMin: 10,
  });
});

test("env values are read", () => {
  const s = loadSettings({
    BOARD_TZ: "UTC", BOARD_DEVICE_TZ: "Europe/Vienna", BOARD_CONTINUE_SHARE: "0.8", BOARD_LESSON_GAP_MIN: "45", BOARD_SPLIT_ON_NAME: "false",
    BOARD_SPLIT_ON_DATE: "false", BOARD_CHAPTER_GAP_MIN: "3.5", BOARD_SETTLE_SEC: "0", BOARD_PARSE_GIVEUP_MIN: "20",
  }, {});
  assert.deepEqual(s, {
    tz: "UTC", deviceTz: "Europe/Vienna", continueShare: 0.8, lessonGapMin: 45, splitOnName: false, splitOnDate: false,
    chapterGapMin: 3.5, settleSec: 0, parseGiveupMin: 20,
  });
});

test("overrides win over env", () => {
  const s = loadSettings({ BOARD_LESSON_GAP_MIN: "45", BOARD_SPLIT_ON_NAME: "false" }, { lessonGapMin: 10, splitOnName: true });
  assert.equal(s.lessonGapMin, 10);
  assert.equal(s.splitOnName, true);
});

const invalid: Array<[string, string]> = [
  ["BOARD_TZ", "Mars/Olympus"], ["BOARD_TZ", ""], ["BOARD_DEVICE_TZ", "Mars/Olympus"],
  ["BOARD_CONTINUE_SHARE", "1.5"], ["BOARD_CONTINUE_SHARE", "half"], ["BOARD_CONTINUE_SHARE", "-0.1"],
  ["BOARD_LESSON_GAP_MIN", "0"], ["BOARD_LESSON_GAP_MIN", "abc"], ["BOARD_LESSON_GAP_MIN", "30min"],
  ["BOARD_SPLIT_ON_NAME", "yes"], ["BOARD_SPLIT_ON_DATE", "1"],
  ["BOARD_CHAPTER_GAP_MIN", "-2"], ["BOARD_CHAPTER_GAP_MIN", ""],
  ["BOARD_SETTLE_SEC", "-1"], ["BOARD_SETTLE_SEC", "NaN"],
  ["BOARD_PARSE_GIVEUP_MIN", "0"], ["BOARD_PARSE_GIVEUP_MIN", "Infinity"],
];
for (const [name, value] of invalid) {
  test(`rejects ${name}=${JSON.stringify(value)}`, () => {
    assert.throws(() => loadSettings({ [name]: value }, {}), (e: unknown) => {
      assert.ok(e instanceof ConfigError);
      assert.ok(e.message.includes(name), e.message);
      assert.ok(e.message.includes(JSON.stringify(value)), e.message);
      return true;
    });
  });
}

test("invalid override is rejected too", () => {
  assert.throws(() => loadSettings({}, { continueShare: 2 }), /BOARD_CONTINUE_SHARE/);
});

test("hash is stable and changes with the settings that shape output", () => {
  const base = settingsHash(DEFAULT_SETTINGS);
  assert.equal(base, settingsHash({ ...DEFAULT_SETTINGS }));
  assert.match(base, /^[0-9a-f]{64}$/);
  const variants = [
    { tz: "UTC" }, { deviceTz: "Europe/Vienna" }, { continueShare: 0.6 }, { lessonGapMin: 31 }, { splitOnName: false }, { splitOnDate: false }, { chapterGapMin: 3 },
  ];
  for (const v of variants) assert.notEqual(settingsHash({ ...DEFAULT_SETTINGS, ...v }), base, JSON.stringify(v));
  assert.equal(settingsHash({ ...DEFAULT_SETTINGS, settleSec: 99 }), base);
});
