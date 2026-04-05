import { readdirSync, statSync } from "fs";
import { join, dirname, basename } from "path";

const COMMANDS = [
  "/add",
  "/ls",
  "/clear",
  "/run",
  "/model",
  "/grep",
  "/diff",
  "/status",
  "/commit",
  "/undo",
  "/cls",
  "/sessions",
  "/resume",
  "/history",
  "/help",
  "/exit",
];

const MODEL_MODES = ["smart", "think"];

/**
 * Readline-compatible completer function.
 * Returns [matches, line].
 */
export function completer(line) {
  // /model completion
  if (line.startsWith("/model ")) {
    const partial = line.slice(7);
    const matches = MODEL_MODES.filter((m) => m.startsWith(partial)).map(
      (m) => "/model " + m,
    );
    return [matches, line];
  }

  // /add file path completion
  if (line.startsWith("/add ")) {
    const partial = line.slice(5);
    const matches = completeFilePath(partial).map((m) => "/add " + m);
    return [matches, line];
  }

  // /grep, /run -- no specific completion
  // Slash command completion
  if (line.startsWith("/")) {
    const matches = COMMANDS.filter((c) => c.startsWith(line));
    return [matches, line];
  }

  // Default: no completion for regular prompts
  return [[], line];
}

function completeFilePath(partial) {
  try {
    // If partial ends with /, list that directory's contents
    const endsWithSlash = partial.endsWith("/");
    const dir = endsWithSlash
      ? join(process.cwd(), partial)
      : partial.includes("/")
        ? join(process.cwd(), dirname(partial))
        : process.cwd();
    const prefix = endsWithSlash
      ? ""
      : partial.includes("/")
        ? basename(partial)
        : partial;
    const dirPrefix = endsWithSlash
      ? partial
      : partial.includes("/")
        ? partial.slice(0, partial.lastIndexOf("/") + 1)
        : "";

    const entries = readdirSync(dir);
    const matches = [];

    for (const entry of entries) {
      if (entry.startsWith(".")) continue; // skip hidden
      if (!entry.startsWith(prefix)) continue;

      const full = join(dir, entry);
      try {
        const stat = statSync(full);
        if (stat.isDirectory()) {
          matches.push(dirPrefix + entry + "/");
        } else {
          matches.push(dirPrefix + entry);
        }
      } catch {
        /* skip unreadable */
      }
    }

    return matches;
  } catch {
    return [];
  }
}
