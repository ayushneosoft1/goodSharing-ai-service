import fs from "node:fs/promises";
import path from "node:path";

export async function backupExistingReports({
  reportFiles,
  backupDir,
  now = new Date(),
}) {
  const timestamp = now.toISOString().replace(/[:.]/g, "-");
  const existingFiles = [];

  for (const file of reportFiles) {
    try {
      await fs.access(file);
      existingFiles.push(file);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  if (existingFiles.length === 0) return [];

  await fs.mkdir(backupDir, { recursive: true });

  const backups = [];

  for (const file of existingFiles) {
    const extension = path.extname(file);
    const basename = path.basename(file, extension);
    const backupPath = path.join(
      backupDir,
      `${basename}-${timestamp}${extension}`,
    );

    await fs.copyFile(file, backupPath);
    backups.push(backupPath);
  }

  return backups;
}
