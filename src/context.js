import { readFileSync, statSync, readdirSync } from "fs";
import { resolve, basename, extname, relative } from "path";

const EXT_TO_LANG = {
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".py": "python",
  ".rb": "ruby",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".cs": "cs",
  ".cpp": "cpp",
  ".c": "c",
  ".h": "c",
  ".hpp": "cpp",
  ".sh": "bash",
  ".json": "json",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".xml": "xml",
  ".html": "html",
  ".css": "css",
  ".sql": "sql",
  ".md": "markdown",
  ".toml": "toml",
  ".svg": "xml",
};

function langForFile(filePath) {
  return EXT_TO_LANG[extname(filePath)] || "";
}

export function expandGlob(pattern) {
  const cwd = process.cwd();
  const abs = resolve(cwd, pattern);
  if (!pattern.includes("*")) return [abs];

  const dir = resolve(cwd, pattern.substring(0, pattern.lastIndexOf("/")));
  const globPart = basename(pattern);
  const re = new RegExp(
    "^" + globPart.replace(/\./g, "\\.").replace(/\*/g, ".*") + "$",
  );

  try {
    return readdirSync(dir)
      .filter((e) => re.test(e))
      .map((e) => resolve(dir, e));
  } catch {
    return [];
  }
}

export function readFileContext(filePath) {
  const abs = resolve(process.cwd(), filePath);
  const stat = statSync(abs);
  if (stat.size > 100_000) {
    throw new Error(
      `File too large (${(stat.size / 1024).toFixed(1)} KB): ${filePath}`,
    );
  }
  const content = readFileSync(abs, "utf-8");
  const lang = langForFile(abs);
  const rel = relative(process.cwd(), abs);
  return `=== FILE: ${rel} ===\n\`\`\`${lang}\n${content}\n\`\`\``;
}

const SYSTEM_PROMPT = `You are a coding agent running inside a CLI tool. You can read files, write files, run commands, and apply patches on the user's machine.

Working directory: ${process.cwd()}

TOOLS - use these XML tags in your response to take actions:

1. WRITE a file (creates dirs if needed):
<WRITE path="src/hello.py">
file contents here
</WRITE>

2. RUN a shell command:
<RUN>npm test</RUN>

3. READ a file:
<READ path="src/hello.py"/>

4. PATCH a file (unified diff format):
<PATCH path="src/hello.py">
--- a/src/hello.py
+++ b/src/hello.py
@@ -1,3 +1,3 @@
 line1
-old line
+new line
 line3
</PATCH>

RULES:
- Use WRITE for new files or full replacements. Use PATCH for small edits to large files.
- Always use relative paths from the working directory.
- Output COMPLETE file contents in WRITE, not snippets.
- You can use multiple commands in one response.
- After a RUN, I will show you the output. If it fails, fix the code and try again.
- After writing files that can be validated (HTML, SVG, code), add a RUN to verify them (e.g. <RUN>node --check file.js</RUN> or <RUN>open file.html</RUN>).
- When the user asks you to look at or check a file, use READ to see it first.
- Be concise. Write code, not essays.
- When asked to create something, just do it with WRITE. Don't ask for confirmation.`;

/**
 * Build prompt with system instruction, file context, command output, and results.
 */
export function buildPrompt(
  userMessage,
  files = [],
  commandOutput = null,
  lastResults = null,
) {
  const parts = [SYSTEM_PROMPT, ""];

  if (files.length > 0) {
    parts.push("Current files in context:\n");
    for (const f of files) {
      try {
        parts.push(readFileContext(f));
      } catch (err) {
        parts.push(`Skipping ${f}: ${err.message}`);
      }
    }
    parts.push("");
  }

  if (commandOutput) {
    parts.push(`Command output (${commandOutput.command}):`);
    parts.push(`Exit code: ${commandOutput.exitCode}`);
    parts.push(commandOutput.output);
    parts.push("");
  }

  if (lastResults && lastResults.length > 0) {
    parts.push("Previous command results:");
    for (const r of lastResults) {
      if (r.type === "write") {
        parts.push(
          `WRITE ${r.path}: ${r.success ? "OK" : "FAILED: " + r.error}`,
        );
      } else if (r.type === "run") {
        parts.push(`RUN ${r.command}: exit ${r.exitCode}`);
        if (r.output) parts.push(r.output.slice(0, 2000));
      } else if (r.type === "read") {
        if (r.success) parts.push(`FILE ${r.path}:\n${r.content}`);
        else parts.push(`READ ${r.path}: FAILED: ${r.error}`);
      } else if (r.type === "patch") {
        parts.push(
          `PATCH ${r.path}: ${r.success ? "OK" : "FAILED: " + r.error}`,
        );
      }
    }
    parts.push("");
  }

  parts.push(userMessage);
  return parts.join("\n");
}
