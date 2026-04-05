import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, mkdirSync, rmSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { runAgentLoop } from "../src/agent-loop.js";
import { ConversationHistory } from "../src/history.js";

const TMP = join(tmpdir(), "c365-multiturn-" + Date.now());

describe("Multi-turn conversation", () => {
  const origCwd = process.cwd();

  it("setup", () => {
    mkdirSync(TMP, { recursive: true });
    process.chdir(TMP);
  });

  it("second turn can reference files from first turn", async () => {
    let turn = 0;
    const send = async (_cdp, prompt) => {
      turn++;
      if (turn === 1) {
        return '<WRITE path="hello.txt">Hello World</WRITE>';
      }
      // Second turn: Copilot should see the file exists
      // Simulate Copilot reading and fixing
      if (prompt.includes("hello.txt") || prompt.includes("Hello World")) {
        return '<WRITE path="hello.txt">Hello World!\nFixed with exclamation.</WRITE>';
      }
      return "I don't see any context about hello.txt";
    };

    const history = new ConversationHistory();

    // Turn 1: create file
    await runAgentLoop({
      sendMessage: send,
      userMessage: "create hello.txt",
      history,
      yolo: true,
    });
    assert.ok(existsSync(join(TMP, "hello.txt")));

    // Turn 2: modify it -- history should carry context
    await runAgentLoop({
      sendMessage: send,
      userMessage: "add an exclamation mark to hello.txt",
      history,
      yolo: true,
      contextFiles: [join(TMP, "hello.txt")],
    });

    const content = readFileSync(join(TMP, "hello.txt"), "utf-8");
    assert.ok(content.includes("!"), "file should have been updated");
  });

  it("history accumulates across turns", async () => {
    const history = new ConversationHistory();
    const send = async () => "No commands needed.";

    await runAgentLoop({
      sendMessage: send,
      userMessage: "turn 1",
      history,
      yolo: true,
    });

    await runAgentLoop({
      sendMessage: send,
      userMessage: "turn 2",
      history,
      yolo: true,
    });

    assert.ok(
      history.length >= 4,
      `should have 4+ messages, got ${history.length}`,
    );
  });

  it("WRITE then READ back verifies content", async () => {
    let turn = 0;
    const send = async (_cdp, prompt) => {
      turn++;
      if (turn === 1) {
        return '<WRITE path="verify.txt">test content 123</WRITE>\n<READ path="verify.txt"/>';
      }
      // Turn 2: after read results fed back
      if (prompt.includes("test content 123")) {
        return "File verified - content is correct.";
      }
      return "Could not verify.";
    };

    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "create and verify",
      history,
      yolo: true,
    });

    assert.ok(existsSync(join(TMP, "verify.txt")));
    assert.ok(results.some((r) => r.type === "read" && r.success));
  });

  it("WRITE then RUN to validate output", async () => {
    const send = async () => {
      return `<WRITE path="check.js">
console.log("validation passed");
process.exit(0);
</WRITE>
<RUN>node check.js</RUN>`;
    };

    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "create and validate",
      history,
      yolo: true,
    });

    const runResult = results.find((r) => r.type === "run");
    assert.ok(runResult, "should have a run result");
    assert.equal(runResult.exitCode, 0);
    assert.ok(runResult.output.includes("validation passed"));
  });

  it("handles Copilot returning garbled/empty response gracefully", async () => {
    let turn = 0;
    const send = async () => {
      turn++;
      if (turn === 1) return '<WRITE path="ok.txt">fine</WRITE>';
      return ""; // empty response on turn 2
    };

    const history = new ConversationHistory();

    // Turn 1 should work
    await runAgentLoop({
      sendMessage: send,
      userMessage: "create file",
      history,
      yolo: true,
    });
    assert.ok(existsSync(join(TMP, "ok.txt")));

    // Turn 2 with empty response should not crash
    await runAgentLoop({
      sendMessage: send,
      userMessage: "do something",
      history,
      yolo: true,
    });
    // Should complete without error
    assert.ok(true);
  });

  it("cleanup", () => {
    process.chdir(origCwd);
    rmSync(TMP, { recursive: true, force: true });
  });
});
