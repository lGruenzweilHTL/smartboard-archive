import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultNameTime, isClassName, isDefaultName, typedName } from "../src/archive/names.ts";

test("default name: local time in the zone, winter and summer", () => {
  assert.equal(defaultNameTime("TpvBoard_2026_12_04_10_44_07", "Europe/Vienna"), Date.UTC(2026, 11, 4, 9, 44, 7));
  assert.equal(defaultNameTime("TpvBoard_2026_07_04_10_44_07", "Europe/Vienna"), Date.UTC(2026, 6, 4, 8, 44, 7));
  assert.equal(defaultNameTime("TpvBoard_2026_12_04_10_44_07", "UTC"), Date.UTC(2026, 11, 4, 10, 44, 7));
  assert.equal(defaultNameTime("TpvBoard_2026_12_04_10_44_07", "America/New_York"), Date.UTC(2026, 11, 4, 15, 44, 7));
});

test("a hash suffix added by ingest does not change a default name", () => {
  assert.equal(isDefaultName("TpvBoard_2026_12_04_10_44_07_a1b2c3d4"), true);
  assert.equal(defaultNameTime("TpvBoard_2026_12_04_10_44_07_a1b2c3d4", "UTC"), Date.UTC(2026, 11, 4, 10, 44, 7));
});

test("typedName strips only ingest's hash suffix", () => {
  assert.equal(typedName("Integrale_0123abcd"), "Integrale");
  assert.equal(typedName("Integrale"), "Integrale");
  assert.equal(typedName("Integrale_1"), "Integrale_1");
});

test("rejects names that do not follow the board's pattern", () => {
  for (const name of [
    "board",
    "TpvBoard_2026_12_04_10_44",
    "TpvBoard_2026_13_04_10_44_07",
    "TpvBoard_2026_12_04_25_44_07",
    "xTpvBoard_2026_12_04_10_44_07",
    "TpvBoard_2026_02_30_10_44_07",
  ]) {
    assert.equal(defaultNameTime(name, "UTC"), null, name);
  }
  assert.equal(isDefaultName("Vektoren"), false);
});

test("class names are lowercase letters, digits and dashes", () => {
  assert.equal(isClassName("4bhif"), true);
  assert.equal(isClassName("r-204"), true);
  for (const name of ["", "4BHIF", "-x", "a b", "a/b", ".hidden"]) assert.equal(isClassName(name), false, name);
});
