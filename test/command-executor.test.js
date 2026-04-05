import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, mkdirSync, rmSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { executeCommand } from "../src/command-executor.js";

const TMP = join(tmpdir(), "c365-cmdexec-" + Date.now());

describe("executeCommand", () => {
  const origCwd = process.cwd();

  it("setup", () => {
    mkdirSync(join(TMP, "src"), { recursive: true });
    writeFileSync(join(TMP, "src", "existing.js"), "const x = 1;\n");
    process.chdir(TMP);
  });

  describe("WRITE", () => {
    it("writes a new file", async () => {
      const result = await executeCommand({
        type: "write",
        path: "src/new.js",
        content: "const y = 2;\n",
      });
      assert.equal(result.success, true);
      assert.equal(
        readFileSync(join(TMP, "src", "new.js"), "utf-8"),
        "const y = 2;\n",
      );
    });

    it("creates directories as needed", async () => {
      const result = await executeCommand({
        type: "write",
        path: "deep/nested/file.txt",
        content: "hello",
      });
      assert.equal(result.success, true);
      assert.ok(existsSync(join(TMP, "deep", "nested", "file.txt")));
    });

    it("overwrites existing file", async () => {
      const result = await executeCommand({
        type: "write",
        path: "src/existing.js",
        content: "const x = 99;\n",
      });
      assert.equal(result.success, true);
      assert.equal(
        readFileSync(join(TMP, "src", "existing.js"), "utf-8"),
        "const x = 99;\n",
      );
    });
  });

  describe("RUN", () => {
    it("executes command and captures output", async () => {
      const result = await executeCommand({
        type: "run",
        command: "echo hello",
      });
      assert.equal(result.success, true);
      assert.equal(result.exitCode, 0);
      assert.ok(result.output.includes("hello"));
    });

    it("captures failed command", async () => {
      const result = await executeCommand({
        type: "run",
        command: 'node -e "process.exit(1)"',
      });
      assert.equal(result.success, false);
      assert.equal(result.exitCode, 1);
    });

    it("captures stderr on failure", async () => {
      const result = await executeCommand({
        type: "run",
        command: "node -e \"console.error('oops'); process.exit(1)\"",
      });
      assert.ok(result.output.includes("oops"));
    });
  });

  describe("READ", () => {
    it("reads an existing file", async () => {
      writeFileSync(join(TMP, "src", "existing.js"), "const x = 1;\n");
      const result = await executeCommand({
        type: "read",
        path: "src/existing.js",
      });
      assert.equal(result.success, true);
      assert.ok(result.content.includes("const x = 1;"));
    });

    it("returns error for missing file", async () => {
      const result = await executeCommand({ type: "read", path: "nope.js" });
      assert.equal(result.success, false);
      assert.ok(
        result.error.includes("ENOENT") ||
          result.error.includes("not found") ||
          result.error.includes("no such"),
      );
    });
  });

  describe("PATCH", () => {
    it("applies a simple unified diff", async () => {
      writeFileSync(join(TMP, "patch-target.js"), "line1\nold line\nline3\n");
      const diff =
        "--- a/patch-target.js\n+++ b/patch-target.js\n@@ -1,3 +1,3 @@\n line1\n-old line\n+new line\n line3\n";
      const result = await executeCommand({
        type: "patch",
        path: "patch-target.js",
        content: diff,
      });
      assert.equal(result.success, true);
      const content = readFileSync(join(TMP, "patch-target.js"), "utf-8");
      assert.ok(content.includes("new line"));
      assert.ok(!content.includes("old line"));
    });

    it("returns error for nonexistent file", async () => {
      const result = await executeCommand({
        type: "patch",
        path: "nope.js",
        content: "diff",
      });
      assert.equal(result.success, false);
    });

    it("returns error when context lines do not match", async () => {
      writeFileSync(join(TMP, "ctx-mismatch.js"), "alpha\nbeta\ngamma\n");
      const diff =
        "--- a/ctx-mismatch.js\n+++ b/ctx-mismatch.js\n@@ -1,3 +1,3 @@\n alpha\n-beta\n+BETA\n WRONG CONTEXT\n";
      const result = await executeCommand({
        type: "patch",
        path: "ctx-mismatch.js",
        content: diff,
      });
      assert.equal(result.success, false);
      assert.ok(result.error.includes("did not apply"));
      // File should be unchanged
      const content = readFileSync(join(TMP, "ctx-mismatch.js"), "utf-8");
      assert.equal(content, "alpha\nbeta\ngamma\n");
    });

    it("returns error when removal line does not match", async () => {
      writeFileSync(join(TMP, "rm-mismatch.js"), "one\ntwo\nthree\n");
      const diff =
        "--- a/rm-mismatch.js\n+++ b/rm-mismatch.js\n@@ -1,3 +1,3 @@\n one\n-WRONG\n+TWO\n three\n";
      const result = await executeCommand({
        type: "patch",
        path: "rm-mismatch.js",
        content: diff,
      });
      assert.equal(result.success, false);
      assert.ok(result.error.includes("did not apply"));
      // File should be unchanged
      const content = readFileSync(join(TMP, "rm-mismatch.js"), "utf-8");
      assert.equal(content, "one\ntwo\nthree\n");
    });
  });

  it("cleanup", () => {
    process.chdir(origCwd);
    rmSync(TMP, { recursive: true, force: true });
  });
});
