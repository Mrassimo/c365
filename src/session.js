import { randomUUID } from "crypto";
import {
  existsSync,
  mkdirSync,
  appendFileSync,
  readFileSync,
  readdirSync,
} from "fs";
import { join } from "path";

const SESSIONS_DIR = "sessions";

function ensureDir(dir) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

function sessionsDir(projectDir) {
  return join(projectDir, SESSIONS_DIR);
}

/**
 * Compute the path to a session's JSONL file.
 */
export function getSessionPath(projectDir, sessionId) {
  return join(sessionsDir(projectDir), `${sessionId}.jsonl`);
}

/**
 * Create a new session. Writes an initial metadata line to the JSONL file.
 */
export function createSession(projectDir, cwd) {
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const dir = sessionsDir(projectDir);
  ensureDir(dir);

  const meta = { type: "session-start", id, createdAt, cwd };
  appendFileSync(getSessionPath(projectDir, id), JSON.stringify(meta) + "\n");

  return { id, createdAt, cwd };
}

/**
 * Append a message to a session's JSONL file.
 * msg should have at minimum: { type: 'user'|'assistant', message: string }
 */
export function saveMessage(projectDir, sessionId, msg) {
  const line = {
    ...msg,
    timestamp: new Date().toISOString(),
  };
  appendFileSync(
    getSessionPath(projectDir, sessionId),
    JSON.stringify(line) + "\n",
  );
}

/**
 * Load a session from its JSONL file.
 * Returns { id, createdAt, cwd, messages[] } or null if not found.
 */
export function loadSession(projectDir, sessionId) {
  const path = getSessionPath(projectDir, sessionId);
  if (!existsSync(path)) return null;

  const lines = readFileSync(path, "utf-8").trim().split("\n");
  let id = sessionId;
  let createdAt = null;
  let cwd = null;
  const messages = [];

  for (const line of lines) {
    const obj = JSON.parse(line);
    if (obj.type === "session-start") {
      id = obj.id;
      createdAt = obj.createdAt;
      cwd = obj.cwd;
    } else {
      messages.push(obj);
    }
  }

  return { id, createdAt, cwd, messages };
}

/**
 * List all sessions in a project directory.
 * Returns array of { id, createdAt } sorted by most recent first.
 */
export function listSessions(projectDir) {
  const dir = sessionsDir(projectDir);
  if (!existsSync(dir)) return [];

  const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  const sessions = [];

  for (const file of files) {
    const path = join(dir, file);
    const firstLine = readFileSync(path, "utf-8").split("\n")[0];
    try {
      const meta = JSON.parse(firstLine);
      sessions.push({
        id: meta.id || file.replace(".jsonl", ""),
        createdAt: meta.createdAt || null,
      });
    } catch {
      // skip corrupt files
    }
  }

  return sessions.sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
  );
}
