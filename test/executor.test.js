import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, mkdirSync, rmSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { runCommand, diffPreview, writeFile } from "../src/executor.js";

const TMP = join(tmpdir(), "c365-exec-test-" + Date.now());

describe("executor", () => {
  const origCwd = process.cwd();

  it("setup", () => {
    mkdirSync(TMP, { recursive: true });
    process.chdir(TMP);
  });

  describe("runCommand", () => {
    it("captures successful command output", () => {
      const result = runCommand('echo "hello world"');
      assert.equal(result.exitCode, 0);
      assert.ok(result.output.includes("hello world"));
      assert.equal(result.command, 'echo "hello world"');
    });

    it("captures failed command output and exit code", () => {
      const result = runCommand('node -e "process.exit(42)"');
      assert.equal(result.exitCode, 42);
    });

    it("captures stderr in output on failure", () => {
      const result = runCommand(
        "node -e \"console.error('oops'); process.exit(1)\"",
      );
      assert.notEqual(result.exitCode, 0);
      assert.ok(result.output.includes("oops"));
    });

    it("handles non-existent command", () => {
      const result = runCommand("nonexistentcommand12345 2>&1");
      assert.notEqual(result.exitCode, 0);
    });
  });

  describe("diffPreview", () => {
    it("shows new file diff for non-existent file", () => {
      const diff = diffPreview("newfile.txt", "hello\n");
      assert.ok(diff.includes("NEW FILE"));
      assert.ok(diff.includes("hello"));
    });

    it("shows line changes between old and new content", () => {
      writeFileSync(join(TMP, "existing.txt"), "line1\nline2\nline3\n");
      const diff = diffPreview("existing.txt", "line1\nmodified\nline3\n");
      assert.ok(diff.includes("-line2"));
      assert.ok(diff.includes("+modified"));
    });

    it("returns null when content is identical", () => {
      writeFileSync(join(TMP, "same.txt"), "unchanged\n");
      const diff = diffPreview("same.txt", "unchanged\n");
      assert.equal(diff, null);
    });
  });

  describe("writeFile", () => {
    it("writes content to a file", () => {
      writeFile("output.txt", "test content");
      assert.equal(
        readFileSync(join(TMP, "output.txt"), "utf-8"),
        "test content",
      );
    });

    it("creates intermediate directories", () => {
      writeFile("deep/nested/dir/file.txt", "nested content");
      assert.ok(existsSync(join(TMP, "deep", "nested", "dir", "file.txt")));
      assert.equal(
        readFileSync(join(TMP, "deep", "nested", "dir", "file.txt"), "utf-8"),
        "nested content",
      );
    });

    it("overwrites existing file", () => {
      writeFile("overwrite.txt", "first");
      writeFile("overwrite.txt", "second");
      assert.equal(readFileSync(join(TMP, "overwrite.txt"), "utf-8"), "second");
    });
  });

  it("cleanup", () => {
    process.chdir(origCwd);
    rmSync(TMP, { recursive: true, force: true });
  });
});
