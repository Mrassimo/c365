import { execSync } from "child_process";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { mkdirSync } from "fs";

/**
 * Run a shell command and capture output.
 */
export function runCommand(command) {
  try {
    const output = execSync(command, {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 1024 * 1024,
      timeout: 60_000,
    });
    return { command, exitCode: 0, output };
  } catch (err) {
    const output = (err.stdout || "") + (err.stderr || "");
    return { command, exitCode: err.status || 1, output };
  }
}

/**
 * Generate a unified diff-like preview of changes.
 */
export function diffPreview(filePath, newContent) {
  const abs = resolve(process.cwd(), filePath);
  if (!existsSync(abs)) {
    return `+++ NEW FILE: ${filePath}\n${newContent}`;
  }
  const old = readFileSync(abs, "utf-8");
  if (old === newContent) return null; // no change

  const oldLines = old.split("\n");
  const newLines = newContent.split("\n");
  const lines = [`--- ${filePath}`, `+++ ${filePath}`];

  // Simple line-by-line diff
  const maxLen = Math.max(oldLines.length, newLines.length);
  for (let i = 0; i < maxLen; i++) {
    const oldLine = i < oldLines.length ? oldLines[i] : undefined;
    const newLine = i < newLines.length ? newLines[i] : undefined;
    if (oldLine === newLine) {
      lines.push(` ${oldLine}`);
    } else {
      if (oldLine !== undefined) lines.push(`-${oldLine}`);
      if (newLine !== undefined) lines.push(`+${newLine}`);
    }
  }
  return lines.join("\n");
}

/**
 * Write content to a file, creating directories as needed.
 */
export function writeFile(filePath, content) {
  const abs = resolve(process.cwd(), filePath);
  const dir = dirname(abs);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(abs, content, "utf-8");
}
