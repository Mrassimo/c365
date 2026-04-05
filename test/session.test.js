import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, readFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

// These modules don't exist yet — TDD!
import {
  createSession,
  saveMessage,
  loadSession,
  listSessions,
  getSessionPath,
} from "../src/session.js";
import { projectDir } from "../src/repl.js";

const TMP = join(tmpdir(), "c365-session-test-" + Date.now());

describe("Session Management", () => {
  const origCwd = process.cwd();

  it("setup", () => {
    mkdirSync(TMP, { recursive: true });
    process.chdir(TMP);
  });

  describe("createSession", () => {
    it("creates a session with a unique ID", () => {
      const session = createSession(TMP, TMP);
      assert.ok(session.id, "session should have an id");
      assert.ok(session.id.length > 8, "id should be reasonably long");
      assert.ok(session.createdAt, "should have createdAt timestamp");
      assert.equal(session.cwd, TMP);
    });

    it("creates the session JSONL file on disk", () => {
      const session = createSession(TMP, TMP);
      const sessionPath = getSessionPath(TMP, session.id);
      assert.ok(existsSync(sessionPath), "JSONL file should exist");
    });

    it("creates unique IDs for multiple sessions", () => {
      const s1 = createSession(TMP, TMP);
      const s2 = createSession(TMP, TMP);
      assert.notEqual(s1.id, s2.id);
    });
  });

  describe("saveMessage", () => {
    it("appends user message to JSONL file", () => {
      const session = createSession(TMP, TMP);
      saveMessage(TMP, session.id, {
        type: "user",
        message: "fix the bug in server.js",
      });

      const lines = readFileSync(getSessionPath(TMP, session.id), "utf-8")
        .trim()
        .split("\n");
      const last = JSON.parse(lines[lines.length - 1]);
      assert.equal(last.type, "user");
      assert.equal(last.message, "fix the bug in server.js");
      assert.ok(last.timestamp, "should have timestamp");
    });

    it("appends assistant message with response", () => {
      const session = createSession(TMP, TMP);
      saveMessage(TMP, session.id, {
        type: "assistant",
        message: "Here is the fix for `src/server.js`:\n```js\ncode\n```",
      });

      const lines = readFileSync(getSessionPath(TMP, session.id), "utf-8")
        .trim()
        .split("\n");
      const last = JSON.parse(lines[lines.length - 1]);
      assert.equal(last.type, "assistant");
      assert.ok(last.message.includes("server.js"));
    });

    it("saves multiple messages in order", () => {
      const session = createSession(TMP, TMP);
      saveMessage(TMP, session.id, { type: "user", message: "msg1" });
      saveMessage(TMP, session.id, { type: "assistant", message: "resp1" });
      saveMessage(TMP, session.id, { type: "user", message: "msg2" });

      const lines = readFileSync(getSessionPath(TMP, session.id), "utf-8")
        .trim()
        .split("\n");
      // First line is session metadata, then 3 messages
      assert.ok(lines.length >= 4);
    });

    it("saves context files list", () => {
      const session = createSession(TMP, TMP);
      saveMessage(TMP, session.id, {
        type: "user",
        message: "fix it",
        contextFiles: ["src/a.js", "src/b.js"],
      });

      const lines = readFileSync(getSessionPath(TMP, session.id), "utf-8")
        .trim()
        .split("\n");
      const last = JSON.parse(lines[lines.length - 1]);
      assert.deepEqual(last.contextFiles, ["src/a.js", "src/b.js"]);
    });
  });

  describe("loadSession", () => {
    it("loads all messages from a session", () => {
      const session = createSession(TMP, TMP);
      saveMessage(TMP, session.id, { type: "user", message: "hello" });
      saveMessage(TMP, session.id, { type: "assistant", message: "hi there" });

      const loaded = loadSession(TMP, session.id);
      assert.equal(loaded.id, session.id);
      assert.ok(loaded.messages.length >= 2);
      assert.equal(loaded.messages[0].type, "user");
      assert.equal(loaded.messages[0].message, "hello");
      assert.equal(loaded.messages[1].type, "assistant");
    });

    it("returns null for non-existent session", () => {
      const loaded = loadSession(TMP, "nonexistent-id");
      assert.equal(loaded, null);
    });
  });

  describe("listSessions", () => {
    it("lists all sessions for a project", () => {
      const sessionDir = join(TMP, "list-test");
      mkdirSync(sessionDir, { recursive: true });
      createSession(sessionDir, sessionDir);
      createSession(sessionDir, sessionDir);

      const sessions = listSessions(sessionDir);
      assert.ok(sessions.length >= 2);
      assert.ok(sessions[0].id);
      assert.ok(sessions[0].createdAt);
    });

    it("returns empty array when no sessions", () => {
      const emptyDir = join(TMP, "empty");
      mkdirSync(emptyDir, { recursive: true });
      const sessions = listSessions(emptyDir);
      assert.equal(sessions.length, 0);
    });
  });

  describe("projectDir collision resistance", () => {
    it("different paths produce different project directories", () => {
      const dir1 = projectDir("/home/user/project-a");
      const dir2 = projectDir("/home/user/project-b");
      assert.notEqual(dir1, dir2, "different paths must map to different dirs");
    });

    it("/tmp/a-b and /tmp/a/b do NOT collide", () => {
      const dir1 = projectDir("/tmp/a-b");
      const dir2 = projectDir("/tmp/a/b");
      assert.notEqual(
        dir1,
        dir2,
        "paths that differ only by separator vs dash must not collide",
      );
    });

    it("same path always returns the same directory", () => {
      const dir1 = projectDir("/some/stable/path");
      const dir2 = projectDir("/some/stable/path");
      assert.equal(dir1, dir2, "same input must be deterministic");
    });
  });

  it("cleanup", () => {
    process.chdir(origCwd);
    rmSync(TMP, { recursive: true, force: true });
  });
});
