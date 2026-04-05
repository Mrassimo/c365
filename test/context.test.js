import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { buildPrompt, expandGlob, readFileContext } from "../src/context.js";

const TMP = join(tmpdir(), "c365-test-" + Date.now());

describe("context", () => {
  // Setup temp files
  const origCwd = process.cwd();

  it("setup", () => {
    mkdirSync(join(TMP, "src"), { recursive: true });
    writeFileSync(join(TMP, "src", "main.py"), 'print("hello")\n');
    writeFileSync(join(TMP, "src", "util.py"), "def add(a, b): return a + b\n");
    writeFileSync(join(TMP, "readme.txt"), "A readme file\n");
    process.chdir(TMP);
  });

  describe("readFileContext", () => {
    it("reads a file and wraps in markdown", () => {
      const ctx = readFileContext("src/main.py");
      assert.ok(ctx.includes("=== FILE: src/main.py ==="));
      assert.ok(ctx.includes("```python"));
      assert.ok(ctx.includes('print("hello")'));
    });

    it("detects language from extension", () => {
      const ctx = readFileContext("src/main.py");
      assert.ok(ctx.includes("```python"));
    });

    it("handles files with unknown extension", () => {
      const ctx = readFileContext("readme.txt");
      assert.ok(ctx.includes("```\n")); // no language tag
    });

    it("throws for files over 100KB", () => {
      const bigFile = join(TMP, "big.txt");
      writeFileSync(bigFile, "x".repeat(200_000));
      assert.throws(() => readFileContext("big.txt"), /too large/i);
    });

    it("throws for non-existent file", () => {
      assert.throws(() => readFileContext("nope.txt"));
    });
  });

  describe("expandGlob", () => {
    it("returns single file when no wildcard", () => {
      const result = expandGlob("src/main.py");
      assert.equal(result.length, 1);
      assert.ok(result[0].endsWith("main.py"));
    });

    it("expands *.py glob", () => {
      const result = expandGlob("src/*.py");
      assert.equal(result.length, 2);
      assert.ok(result.some((f) => f.endsWith("main.py")));
      assert.ok(result.some((f) => f.endsWith("util.py")));
    });

    it("returns empty for non-matching glob", () => {
      const result = expandGlob("src/*.rs");
      assert.equal(result.length, 0);
    });
  });

  describe("buildPrompt", () => {
    it("includes user message", () => {
      const prompt = buildPrompt("fix the bug", [], null);
      assert.ok(prompt.includes("fix the bug"));
    });

    it("includes file context", () => {
      const files = [join(TMP, "src", "main.py")];
      const prompt = buildPrompt("fix it", files, null);
      assert.ok(prompt.includes("=== FILE:"));
      assert.ok(prompt.includes('print("hello")'));
      assert.ok(prompt.includes("fix it"));
    });

    it("includes command output", () => {
      const cmdOut = {
        command: "npm test",
        exitCode: 1,
        output: "FAIL: test1",
      };
      const prompt = buildPrompt("fix it", [], cmdOut);
      assert.ok(prompt.includes("npm test"));
      assert.ok(prompt.includes("Exit code: 1"));
      assert.ok(prompt.includes("FAIL: test1"));
    });

    it("includes files + command output + message in order", () => {
      const files = [join(TMP, "src", "main.py")];
      const cmdOut = { command: "pytest", exitCode: 1, output: "error" };
      const prompt = buildPrompt("fix it", files, cmdOut);

      const filePos = prompt.indexOf("=== FILE:");
      const cmdPos = prompt.indexOf("pytest");
      const msgPos = prompt.lastIndexOf("fix it");

      assert.ok(filePos < cmdPos, "files before command output");
      assert.ok(cmdPos < msgPos, "command output before message");
    });

    it("includes system prompt with XML tag protocol", () => {
      const prompt = buildPrompt("hello", [], null);
      assert.ok(
        prompt.includes("<WRITE"),
        "system prompt should document WRITE",
      );
      assert.ok(prompt.includes("<RUN>"), "system prompt should document RUN");
      assert.ok(prompt.includes("<READ"), "system prompt should document READ");
      assert.ok(
        prompt.includes("<PATCH"),
        "system prompt should document PATCH",
      );
    });

    it("includes last results when provided", () => {
      const results = [
        { type: "write", success: true, path: "x.js" },
        {
          type: "run",
          command: "node x.js",
          exitCode: 1,
          output: "Error: boom",
        },
      ];
      const prompt = buildPrompt("fix it", [], null, results);
      assert.ok(prompt.includes("WRITE x.js: OK"));
      assert.ok(prompt.includes("exit 1"));
      assert.ok(prompt.includes("Error: boom"));
    });

    it("skips unreadable files with warning", () => {
      const files = [join(TMP, "does-not-exist.py")];
      const prompt = buildPrompt("fix it", files, null);
      assert.ok(prompt.includes("fix it"));
      // Should not throw, just skip
    });
  });

  // Cleanup
  it("cleanup", () => {
    process.chdir(origCwd);
    rmSync(TMP, { recursive: true, force: true });
  });
});
