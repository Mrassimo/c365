import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative, extname } from "path";

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".c365",
  ".next",
  "dist",
  "build",
  "coverage",
  ".cache",
  "__pycache__",
  ".venv",
  "vendor",
]);

const BINARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".svg",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".mp3",
  ".mp4",
  ".zip",
  ".tar",
  ".gz",
  ".pdf",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
]);

/**
 * Search files recursively for a regex pattern.
 * Returns array of { file, line, lineNum, match }.
 */
export function grepFiles(pattern, glob, dir = process.cwd(), maxDepth = 8) {
  const re = new RegExp(pattern, "i");
  const globRe = glob
    ? new RegExp("^" + glob.replace(/\./g, "\\.").replace(/\*/g, ".*") + "$")
    : null;
  const results = [];

  function walk(d, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(d);
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.startsWith(".") && SKIP_DIRS.has(entry)) continue;
      if (SKIP_DIRS.has(entry)) continue;

      const full = join(d, entry);
      let stat;
      try {
        stat = statSync(full);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        walk(full, depth + 1);
      } else if (stat.isFile()) {
        if (BINARY_EXTS.has(extname(entry))) continue;
        if (stat.size > 100_000) continue;
        if (globRe && !globRe.test(entry)) continue;

        try {
          const content = readFileSync(full, "utf-8");
          const lines = content.split("\n");
          for (let i = 0; i < lines.length; i++) {
            if (re.test(lines[i])) {
              results.push({
                file: relative(process.cwd(), full),
                line: lines[i].trim(),
                lineNum: i + 1,
              });
            }
          }
        } catch {
          /* skip unreadable */
        }
      }
    }
  }

  walk(dir, 0);
  return results;
}
