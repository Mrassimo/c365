import path from "node:path";

/**
 * Parse structured command tags from Copilot's response text.
 * Supports: <WRITE path="...">content</WRITE>
 *           <RUN>command</RUN>
 *           <READ path="..."/>
 *           <PATCH path="...">diff</PATCH>
 */
export function parseCommands(text) {
  if (!text || typeof text !== "string") return [];

  const commands = [];

  // Match all command tags with a single regex scan
  const tagPattern =
    /<(WRITE|PATCH)\s+path\s*=\s*["']([^"']+)["']\s*>([\s\S]*?)<\/\1>|<RUN>([\s\S]*?)<\/RUN>|<READ\s+path\s*=\s*["']([^"']+)["']\s*\/?><\/READ>|<READ\s+path\s*=\s*["']([^"']+)["']\s*\/>/g;

  let match;
  while ((match = tagPattern.exec(text)) !== null) {
    if (match[1] === "WRITE" || match[1] === "PATCH") {
      const path = match[2];
      const content = match[3];
      if (!validatePath(path)) continue;
      commands.push({
        type: match[1].toLowerCase(),
        path,
        content: content.replace(/^\n/, "").replace(/\n$/, ""),
      });
    } else if (match[4] !== undefined) {
      // RUN
      const command = match[4].trim();
      if (command) {
        commands.push({ type: "run", command });
      }
    } else if (match[5] || match[6]) {
      // READ (closing tag or self-closing)
      const path = match[5] || match[6];
      if (!validatePath(path)) continue;
      commands.push({ type: "read", path });
    }
  }

  return commands;
}

export function validatePath(p) {
  if (!p) return false;
  // Reject absolute paths (cross-platform)
  if (path.isAbsolute(p)) return false;
  // Also catch Windows absolute paths with lowercase drive letters (e.g. c:\...)
  if (/^[a-zA-Z]:[\\\/]/.test(p)) return false;
  // Normalize and verify the resolved path stays within cwd
  const resolved = path.resolve(p);
  const cwd = process.cwd();
  if (!resolved.startsWith(cwd + path.sep) && resolved !== cwd) return false;
  return true;
}
