import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, mkdirSync, rmSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { runAgentLoop } from "../src/agent-loop.js";
import { ConversationHistory } from "../src/history.js";

const TMP = join(tmpdir(), "c365-loop-" + Date.now());

/**
 * Mock sendMessage that returns canned responses in sequence.
 */
function mockSendMessage(responses) {
  let turn = 0;
  return async (_cdp, _text) => {
    const resp =
      turn < responses.length ? responses[turn] : "No more commands.";
    turn++;
    return resp;
  };
}

describe("runAgentLoop", () => {
  const origCwd = process.cwd();

  it("setup", () => {
    mkdirSync(join(TMP, "src"), { recursive: true });
    process.chdir(TMP);
  });

  it("executes a single WRITE command", async () => {
    const send = mockSendMessage([
      'Here you go:\n<WRITE path="hello.txt">Hello World</WRITE>',
    ]);
    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "create hello.txt",
      history,
      yolo: true,
    });
    assert.ok(existsSync(join(TMP, "hello.txt")));
    assert.equal(readFileSync(join(TMP, "hello.txt"), "utf-8"), "Hello World");
    assert.ok(results.length >= 1);
  });

  it("executes WRITE + RUN in sequence", async () => {
    const send = mockSendMessage([
      '<WRITE path="src/check.js">console.log("PASS"); process.exit(0);</WRITE>\n<RUN>node src/check.js</RUN>',
    ]);
    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "write and run a test",
      history,
      yolo: true,
    });
    assert.ok(existsSync(join(TMP, "src", "check.js")));
    // Should have both write and run results
    const types = results.map((r) => r.type);
    assert.ok(types.includes("write"));
    assert.ok(types.includes("run"));
  });

  it("iterates when RUN fails then succeeds", async () => {
    const send = mockSendMessage([
      // Turn 1: write broken code + run
      '<WRITE path="src/app.js">throw new Error("bug");</WRITE>\n<RUN>node src/app.js</RUN>',
      // Turn 2: fix + run
      '<WRITE path="src/app.js">console.log("fixed");</WRITE>\n<RUN>node src/app.js</RUN>',
    ]);
    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "fix the code",
      history,
      yolo: true,
      maxIterations: 5,
    });
    // Should have iterated twice
    const content = readFileSync(join(TMP, "src", "app.js"), "utf-8");
    assert.ok(content.includes("fixed"));
  });

  it("stops when no commands in response", async () => {
    const send = mockSendMessage([
      "I looked at the code and everything seems fine. No changes needed.",
    ]);
    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "check the code",
      history,
      yolo: true,
    });
    assert.equal(results.length, 0);
  });

  it("respects maxIterations", async () => {
    let calls = 0;
    const send = async () => {
      calls++;
      return "<RUN>exit 1</RUN>";
    };
    const history = new ConversationHistory();
    await runAgentLoop({
      sendMessage: send,
      userMessage: "keep failing",
      history,
      yolo: true,
      maxIterations: 3,
    });
    assert.ok(calls <= 3, `should stop at 3 iterations, got ${calls}`);
  });

  it("adds messages to history", async () => {
    const send = mockSendMessage(['<WRITE path="tracked.txt">content</WRITE>']);
    const history = new ConversationHistory();
    await runAgentLoop({
      sendMessage: send,
      userMessage: "track this",
      history,
      yolo: true,
    });
    assert.ok(history.length >= 2, "should have user + assistant messages");
  });

  it("handles READ command", async () => {
    writeFileSync(join(TMP, "readme.md"), "# Hello\n");
    const send = mockSendMessage(['<READ path="readme.md"/>']);
    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "read the readme",
      history,
      yolo: true,
    });
    assert.ok(
      results.some((r) => r.type === "read" && r.content.includes("# Hello")),
    );
  });

  it("cleanup", () => {
    process.chdir(origCwd);
    rmSync(TMP, { recursive: true, force: true });
  });
});
