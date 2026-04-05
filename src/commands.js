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

  // Two-pass approach to prevent content inside WRITE/PATCH bodies from
  // being interpreted as RUN/READ commands (tag injection).

  // Pass 1: Extract WRITE and PATCH blocks, record their positions, and
  // replace them with a placeholder so Pass 2 cannot see their content.
  const contentBlocks = []; // { index, type, path, content, origStart }
  const wpPattern =
    /<(WRITE|PATCH)\s+path\s*=\s*["']([^"']+)["']\s*>([\s\S]*?)<\/\1>/g;
  let remaining = text;
  let wpMatch;
  // We rebuild `remaining` by replacing WRITE/PATCH blocks with a sentinel
  // that cannot match RUN/READ patterns.
  const sentinels = [];
  while ((wpMatch = wpPattern.exec(text)) !== null) {
    const tagType = wpMatch[1].toLowerCase();
    const p = wpMatch[2];
    const content = wpMatch[3];
    if (!validatePath(p)) continue;
    sentinels.push({
      start: wpMatch.index,
      end: wpMatch.index + wpMatch[0].length,
      type: tagType,
      path: p,
      content: content.replace(/^\n/, "").replace(/\n$/, ""),
    });
  }

  // Build remaining text (text outside WRITE/PATCH) and an ordered command list
  // preserving the original document order of all tags.
  const commands = [];

  // Collect RUN/READ from the text *outside* WRITE/PATCH blocks
  let cursor = 0;
  let outsideText = "";
  const outsideRanges = []; // { textStart, origStart, length }
  for (const s of sentinels) {
    if (s.start > cursor) {
      outsideRanges.push({
        textStart: outsideText.length,
        origStart: cursor,
        length: s.start - cursor,
      });
      outsideText += text.slice(cursor, s.start);
    }
    cursor = s.end;
  }
  if (cursor < text.length) {
    outsideRanges.push({
      textStart: outsideText.length,
      origStart: cursor,
      length: text.length - cursor,
    });
    outsideText += text.slice(cursor);
  }

  // Helper: map a position in outsideText back to original text position
  function outsidePosToOriginal(pos) {
    for (const r of outsideRanges) {
      if (pos >= r.textStart && pos < r.textStart + r.length) {
        return r.origStart + (pos - r.textStart);
      }
    }
    // Past the end
    const last = outsideRanges[outsideRanges.length - 1];
    if (last) return last.origStart + last.length;
    return pos;
  }

  // Pass 2: Parse RUN and READ from the outside text only
  const runReadPattern =
    /<RUN>([\s\S]*?)<\/RUN>|<READ\s+path\s*=\s*["']([^"']+)["']\s*\/?><\/READ>|<READ\s+path\s*=\s*["']([^"']+)["']\s*\/>/g;

  let rrMatch;
  // Collect all tags with their original positions for ordering
  const allTags = [];

  for (const s of sentinels) {
    allTags.push({ origPos: s.start, ...s });
  }

  while ((rrMatch = runReadPattern.exec(outsideText)) !== null) {
    const origPos = outsidePosToOriginal(rrMatch.index);
    if (rrMatch[1] !== undefined) {
      // RUN
      const command = rrMatch[1].trim();
      if (command) {
        allTags.push({ origPos, type: "run", command });
      }
    } else if (rrMatch[2] || rrMatch[3]) {
      // READ
      const p = rrMatch[2] || rrMatch[3];
      if (!validatePath(p)) continue;
      allTags.push({ origPos, type: "read", path: p });
    }
  }

  // Sort by original document order
  allTags.sort((a, b) => a.origPos - b.origPos);

  for (const tag of allTags) {
    if (tag.type === "write" || tag.type === "patch") {
      commands.push({ type: tag.type, path: tag.path, content: tag.content });
    } else if (tag.type === "run") {
      commands.push({ type: "run", command: tag.command });
    } else if (tag.type === "read") {
      commands.push({ type: "read", path: tag.path });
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
