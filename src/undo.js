import { existsSync, readFileSync, writeFileSync, unlinkSync } from "fs";
import { resolve } from "path";

/** Stack of file snapshots: { path, existed, content } */
const snapshots = [];

/**
 * Record the current state of a file before modifying it.
 * Call this BEFORE writing/patching a file.
 */
export function recordSnapshot(filePath) {
  const abs = resolve(process.cwd(), filePath);
  const existed = existsSync(abs);
  const content = existed ? readFileSync(abs, "utf-8") : null;
  snapshots.push({ path: filePath, abs, existed, content });
}

/**
 * Undo the most recent snapshot -- restore file to its previous state.
 * Returns false if nothing to undo.
 */
export function undoLast() {
  const snap = snapshots.pop();
  if (!snap) return false;

  if (snap.existed) {
    writeFileSync(snap.abs, snap.content, "utf-8");
  } else {
    // File didn't exist before -- delete it
    try {
      unlinkSync(snap.abs);
    } catch {
      /* already gone */
    }
  }

  return { path: snap.path, restored: snap.existed };
}

/**
 * How many undo steps are available.
 */
export function undoCount() {
  return snapshots.length;
}
