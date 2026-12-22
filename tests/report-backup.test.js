import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { backupExistingReports } from "../evaluation/report-backup.js";

test("backs up existing JSON and Markdown reports without changing originals", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "moderation-backup-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const json = path.join(directory, "report.json");
  const markdown = path.join(directory, "report.md");
  const backupDir = path.join(directory, "backups");

  await fs.writeFile(json, '{"status":"PARTIAL"}');
  await fs.writeFile(markdown, "# Original report");

  const backups = await backupExistingReports({
    reportFiles: [json, markdown],
    backupDir,
    now: new Date("2026-12-22T10:00:00.000Z"),
  });

  assert.equal(backups.length, 2);
  assert.equal(
    await fs.readFile(path.join(backupDir, "report-2026-12-22T10-00-00-000Z.json"), "utf8"),
    '{"status":"PARTIAL"}',
  );
  assert.equal(
    await fs.readFile(path.join(backupDir, "report-2026-12-22T10-00-00-000Z.md"), "utf8"),
    "# Original report",
  );
  assert.equal(await fs.readFile(json, "utf8"), '{"status":"PARTIAL"}');
  assert.equal(await fs.readFile(markdown, "utf8"), "# Original report");
});

test("skips missing report files", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "moderation-backup-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const existing = path.join(directory, "report.json");
  await fs.writeFile(existing, '{"ok":true}');

  const backups = await backupExistingReports({
    reportFiles: [existing, path.join(directory, "missing.md")],
    backupDir: path.join(directory, "backups"),
    now: new Date("2026-12-22T10:00:00.000Z"),
  });

  assert.equal(backups.length, 1);
  assert.equal(await fs.readFile(backups[0], "utf8"), '{"ok":true}');
});

test("does not create a backup directory when no reports exist", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "moderation-backup-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const backupDir = path.join(directory, "backups");

  const backups = await backupExistingReports({
    reportFiles: [path.join(directory, "missing.json")],
    backupDir,
  });

  assert.deepEqual(backups, []);
  await assert.rejects(fs.access(backupDir), { code: "ENOENT" });
});
