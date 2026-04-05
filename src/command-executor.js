import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { resolve, dirname } from "path";
import { execSync } from "child_process";
import { recordSnapshot } from "./undo.js";

/**
 * Execute a single parsed command object.
 * Returns a result object with at minimum { type, success }.
 */
export async function executeCommand(cmd) {
  switch (cmd.type) {
    case "write":
      return execWrite(cmd);
    case "run":
      return execRun(cmd);
    case "read":
      return execRead(cmd);
    case "patch":
      return execPatch(cmd);
    default:
      return {
        type: cmd.type,
        success: false,
        error: `Unknown command type: ${cmd.type}`,
      };
  }
}

function execWrite(cmd) {
  try {
    const abs = resolve(process.cwd(), cmd.path);
    const dir = dirname(abs);
    const existed = existsSync(abs);
    recordSnapshot(cmd.path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(abs, cmd.content, "utf-8");
    return { type: "write", success: true, path: cmd.path, created: !existed };
  } catch (err) {
    return {
      type: "write",
      success: false,
      path: cmd.path,
      error: err.message,
    };
  }
}

const DANGEROUS_PATTERNS = [
  /\brm\s+(-\w*r\w*\s+-\w*f\w*|-\w*f\w*\s+-\w*r\w*|-\w*rf\w*)\s+\/\s*$/,
  /\brm\s+(-\w*r\w*\s+-\w*f\w*|-\w*f\w*\s+-\w*r\w*|-\w*rf\w*)\s+\/(?!\w)/,
  /\brm\s+(-\w*r\w*\s+-\w*f\w*|-\w*f\w*\s+-\w*r\w*|-\w*rf\w*)\s+~\s*/,
  /\bmkfs\b/,
  /\bdd\s+if=/,
  /:\(\)\{\s*:\|\:&\s*\};:/,
  />\s*\/dev\/sd[a-z]/,
  /\bchmod\s+(-\w*R\w*\s+)?777\s+\/\s*$/,
  /\bchmod\s+(-\w*R\w*\s+)?777\s+\/(?!\w)/,
  /\bcurl\b.*\|\s*(ba)?sh\b/,
  /\bwget\b.*\|\s*(ba)?sh\b/,
];

export function isDangerousCommand(cmd) {
  if (!cmd || typeof cmd !== "string") return false;
  return DANGEROUS_PATTERNS.some((pattern) => pattern.test(cmd));
}

function execRun(cmd) {
  if (isDangerousCommand(cmd.command)) {
    return {
      type: "run",
      success: false,
      command: cmd.command,
      exitCode: 1,
      output:
        "Blocked: command matches a dangerous pattern and was not executed.",
    };
  }

  try {
    const output = execSync(cmd.command, {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 1024 * 1024,
      timeout: 60_000,
    });
    return {
      type: "run",
      success: true,
      command: cmd.command,
      exitCode: 0,
      output,
    };
  } catch (err) {
    const output = (err.stdout || "") + (err.stderr || "");
    return {
      type: "run",
      success: false,
      command: cmd.command,
      exitCode: err.status || 1,
      output,
    };
  }
}

function execRead(cmd) {
  try {
    const abs = resolve(process.cwd(), cmd.path);
    const content = readFileSync(abs, "utf-8");
    return { type: "read", success: true, path: cmd.path, content };
  } catch (err) {
    return { type: "read", success: false, path: cmd.path, error: err.message };
  }
}

function execPatch(cmd) {
  try {
    const abs = resolve(process.cwd(), cmd.path);
    if (!existsSync(abs)) {
      return {
        type: "patch",
        success: false,
        path: cmd.path,
        error: "File not found",
      };
    }

    recordSnapshot(cmd.path);
    const original = readFileSync(abs, "utf-8");
    const patched = applyUnifiedDiff(original, cmd.content);

    if (patched === null) {
      return {
        type: "patch",
        success: false,
        path: cmd.path,
        error: "Diff did not apply cleanly",
      };
    }

    writeFileSync(abs, patched, "utf-8");
    return { type: "patch", success: true, path: cmd.path };
  } catch (err) {
    return {
      type: "patch",
      success: false,
      path: cmd.path,
      error: err.message,
    };
  }
}

/**
 * Apply a unified diff to source text. Returns patched text or null on failure.
 */
function applyUnifiedDiff(source, diff) {
  const lines = source.split("\n");
  const diffLines = diff.split("\n");
  const result = [...lines];
  let offset = 0;

  for (let i = 0; i < diffLines.length; i++) {
    const line = diffLines[i];

    // Parse hunk header: @@ -start,count +start,count @@
    const hunkMatch = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (!hunkMatch) continue;

    const oldStart = parseInt(hunkMatch[1], 10) - 1; // 0-indexed

    // Collect all diff lines for this hunk
    const hunkLines = [];
    let j;
    for (j = i + 1; j < diffLines.length; j++) {
      const dl = diffLines[j];
      if (dl.startsWith("@@") || dl.startsWith("---") || dl.startsWith("+++")) {
        break;
      }
      hunkLines.push(dl);
    }
    i = j - 1;

    // Verification pass: check that all context and removal lines match the source
    let verifyPos = oldStart + offset;
    for (const hl of hunkLines) {
      if (hl.startsWith(" ")) {
        const expected = hl.slice(1);
        if (verifyPos >= result.length || result[verifyPos] !== expected) {
          return null;
        }
        verifyPos++;
      } else if (hl.startsWith("-")) {
        const expected = hl.slice(1);
        if (verifyPos >= result.length || result[verifyPos] !== expected) {
          return null;
        }
        verifyPos++;
      }
      // '+' lines don't correspond to existing source lines; skip in verify
    }

    // Apply pass: all lines verified, now mutate result
    let pos = oldStart + offset;
    for (const hl of hunkLines) {
      if (hl.startsWith("-")) {
        result.splice(pos, 1);
        offset--;
      } else if (hl.startsWith("+")) {
        result.splice(pos, 0, hl.slice(1));
        pos++;
        offset++;
      } else if (hl.startsWith(" ")) {
        pos++;
      }
    }
  }

  return result.join("\n");
}
