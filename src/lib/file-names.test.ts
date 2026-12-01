import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appFileName } from "./file-names.ts";

describe("nomi dei file", () => {
  it("ogni file salvato dice da quale app viene, una volta sola", () => {
    assert.equal(appFileName("backup-2026-12-01.json"), "multisede-backup-2026-12-01.json");
    assert.equal(appFileName("multisede-backup-2026-12-01.json"), "multisede-backup-2026-12-01.json");
  });
});
