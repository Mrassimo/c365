import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { execSync } from "child_process";

// Tab completion
import { completer } from "../src/completions.js";
// Git commands
import { gitStatus, gitDiff, gitCommit } from "../src/git.js";
// Grep
import { grepFiles } from "../src/search.js";
// Undo
import { recordSnapshot, undoLast } from "../src/undo.js";

const TMP = join(tmpdir(), "c365-repl-features-" + Date.now());

describe("Tab completion", () => {
  it("completes slash commands", () => {
    const [matches] = completer("/he");
    assert.ok(matches.includes("/help"));
  });

  it("completes all commands on bare /", () => {
    const [matches] = completer("/");
    assert.ok(matches.includes("/add"));
    assert.ok(matches.includes("/run"));
    assert.ok(matches.includes("/model"));
    assert.ok(matches.includes("/help"));
    assert.ok(matches.length >= 10);
  });

  it("completes /add with file paths", () => {
    const origCwd = process.cwd();
    mkdirSync(join(TMP, "src"), { recursive: true });
    writeFileSync(join(TMP, "src", "app.js"), "");
    writeFileSync(join(TMP, "src", "util.js"), "");
    writeFileSync(join(TMP, "readme.md"), "");
    process.chdir(TMP);

    const [matches] = completer("/add src/");
    assert.ok(
      matches.some((m) => m.includes("app.js")),
      `should have app.js, got: ${matches}`,
    );
    assert.ok(matches.some((m) => m.includes("util.js")));

    process.chdir(origCwd);
  });

  it("returns empty for unknown prefix", () => {
    const [matches] = completer("/zzz");
    assert.equal(matches.length, 0);
  });

  it("completes /model with modes", () => {
    const [matches] = completer("/model ");
    assert.ok(matches.includes("/model smart"));
    assert.ok(matches.includes("/model think"));
  });
});

describe("Git integration", () => {
  const origCwd = process.cwd();

  it("setup", () => {
    const dir = join(TMP, "git-test");
    mkdirSync(dir, { recursive: true });
    process.chdir(dir);
    execSync(
      "git init && git config user.email test@test.com && git config user.name test",
      { cwd: dir },
    );
    writeFileSync(join(dir, "file.txt"), "hello\n");
    execSync("git add . && git commit -m init", { cwd: dir });
  });

  it("gitStatus returns clean status", () => {
    const result = gitStatus();
    assert.equal(result.exitCode, 0);
    // --short --branch on clean repo: only the branch line, no file entries
    const fileLines = result.output
      .trim()
      .split("\n")
      .filter((l) => !l.startsWith("##"));
    assert.equal(fileLines.length, 0, "no modified files on clean repo");
  });

  it("gitStatus shows modified files", () => {
    writeFileSync(join(process.cwd(), "file.txt"), "changed\n");
    const result = gitStatus();
    assert.ok(result.output.includes("file.txt"));
  });

  it("gitDiff shows changes", () => {
    const result = gitDiff();
    assert.ok(result.output.includes("-hello"));
    assert.ok(result.output.includes("+changed"));
  });

  it("gitCommit stages and commits", () => {
    const result = gitCommit("test commit");
    assert.equal(result.exitCode, 0);
    assert.ok(
      result.output.includes("test commit") ||
        result.output.includes("1 file changed"),
    );
  });

  it("cleanup", () => {
    process.chdir(origCwd);
  });
});

describe("Grep / search", () => {
  const origCwd = process.cwd();

  it("setup", () => {
    const dir = join(TMP, "grep-test");
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "src", "app.js"),
      "function hello() {\n  return 'world';\n}\n",
    );
    writeFileSync(
      join(dir, "src", "util.js"),
      "export function add(a, b) { return a + b; }\n",
    );
    writeFileSync(join(dir, "readme.md"), "# My App\n\nA hello world app.\n");
    process.chdir(dir);
  });

  it("finds matches across files", () => {
    const results = grepFiles("hello");
    assert.ok(
      results.length >= 2,
      `should find hello in 2+ files, got ${results.length}`,
    );
    assert.ok(results.some((r) => r.file.includes("app.js")));
    assert.ok(results.some((r) => r.file.includes("readme.md")));
  });

  it("returns empty for no matches", () => {
    const results = grepFiles("nonexistent_string_xyz");
    assert.equal(results.length, 0);
  });

  it("supports regex patterns", () => {
    const results = grepFiles("function\\s+\\w+");
    assert.ok(results.length >= 2);
  });

  it("respects file type filter", () => {
    const results = grepFiles("hello", "*.js");
    assert.ok(results.every((r) => r.file.endsWith(".js")));
  });

  it("cleanup", () => {
    process.chdir(origCwd);
  });
});

describe("Undo", () => {
  const origCwd = process.cwd();

  it("setup", () => {
    const dir = join(TMP, "undo-test");
    mkdirSync(dir, { recursive: true });
    process.chdir(dir);
  });

  it("records and restores file snapshot", () => {
    const file = join(process.cwd(), "target.txt");
    writeFileSync(file, "original content");

    recordSnapshot("target.txt");
    writeFileSync(file, "modified content");

    const result = undoLast();
    assert.ok(result, "should have something to undo");
    assert.equal(readFileSync(file, "utf-8"), "original content");
  });

  it("records snapshot for new file (undo = delete)", () => {
    recordSnapshot("newfile.txt");
    writeFileSync(join(process.cwd(), "newfile.txt"), "new stuff");

    const result = undoLast();
    assert.ok(result);
    assert.ok(
      !existsSync(join(process.cwd(), "newfile.txt")),
      "file should be deleted on undo",
    );
  });

  it("returns false when nothing to undo", () => {
    const result = undoLast();
    assert.equal(result, false);
  });

  it("cleanup", () => {
    process.chdir(origCwd);
    rmSync(TMP, { recursive: true, force: true });
  });
});
