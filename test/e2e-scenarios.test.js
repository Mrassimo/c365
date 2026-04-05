import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, mkdirSync, rmSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { execSync } from "child_process";
import { runAgentLoop } from "../src/agent-loop.js";
import { ConversationHistory } from "../src/history.js";
import { buildPrompt } from "../src/context.js";

const TMP = join(tmpdir(), "c365-e2e-scenarios-" + Date.now());

/**
 * Simulate Copilot: given a prompt, return a realistic response with commands.
 * This is what Copilot WOULD return given our system prompt.
 */
function simulatedCopilot(responses) {
  let turn = 0;
  return async (_cdp, prompt) => {
    const resp =
      turn < responses.length
        ? responses[turn]
        : "Everything looks good. No changes needed.";
    turn++;
    return typeof resp === "function" ? resp(prompt) : resp;
  };
}

describe("E2E Scenarios (simulated Copilot)", () => {
  const origCwd = process.cwd();

  it("setup", () => {
    mkdirSync(join(TMP, "src"), { recursive: true });
    writeFileSync(join(TMP, "package.json"), '{"type":"module"}');
    process.chdir(TMP);
  });

  // ============================================================
  // Scenario 1: Create and run a fibonacci script
  // Classic "write me a script and run it"
  // ============================================================
  it("Scenario 1: fibonacci script -- create + run", async () => {
    const send = simulatedCopilot([
      `Sure! Here's a fibonacci script:

<WRITE path="fib.js">
function fibonacci(limit) {
  let a = 0, b = 1;
  const result = [];
  while (a <= limit) {
    result.push(a);
    [a, b] = [b, a + b];
  }
  return result;
}

console.log(fibonacci(100).join(', '));
</WRITE>

Let me run it:

<RUN>node fib.js</RUN>`,
    ]);

    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage:
        "Create a node script that prints fibonacci numbers up to 100, then run it",
      history,
      yolo: true,
      buildPrompt,
    });

    // File should exist
    assert.ok(existsSync(join(TMP, "fib.js")));

    // Run result should have succeeded
    const runResult = results.find((r) => r.type === "run");
    assert.ok(runResult, "should have run the script");
    assert.equal(runResult.exitCode, 0);
    assert.ok(
      runResult.output.includes("0, 1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89"),
    );

    console.log("    Scenario 1 output:", runResult.output.trim());
  });

  // ============================================================
  // Scenario 2: Multi-file project with tests
  // The classic "create module + tests + run"
  // ============================================================
  it("Scenario 2: calculator module + tests + run", async () => {
    const send = simulatedCopilot([
      `I'll create the calculator module and tests:

<WRITE path="calc.js">
export function add(a, b) { return a + b; }
export function subtract(a, b) { return a - b; }
export function multiply(a, b) { return a * b; }
export function divide(a, b) {
  if (b === 0) throw new Error("Division by zero");
  return a / b;
}
</WRITE>

<WRITE path="calc.test.js">
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { add, subtract, multiply, divide } from "./calc.js";

describe("calculator", () => {
  it("adds", () => assert.equal(add(2, 3), 5));
  it("subtracts", () => assert.equal(subtract(5, 3), 2));
  it("multiplies", () => assert.equal(multiply(3, 4), 12));
  it("divides", () => assert.equal(divide(10, 2), 5));
  it("throws on divide by zero", () => {
    assert.throws(() => divide(1, 0), /Division by zero/);
  });
});
</WRITE>

<RUN>node --test calc.test.js</RUN>`,
    ]);

    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage:
        "Create a calculator module with add/subtract/multiply/divide, write tests, run them",
      history,
      yolo: true,
      buildPrompt,
    });

    assert.ok(existsSync(join(TMP, "calc.js")));
    assert.ok(existsSync(join(TMP, "calc.test.js")));

    const runResult = results.find((r) => r.type === "run");
    assert.ok(runResult);
    assert.equal(
      runResult.exitCode,
      0,
      `Tests should pass. Output: ${runResult.output}`,
    );

    console.log("    Scenario 2: tests passed");
  });

  // ============================================================
  // Scenario 3: Fix a bug -- auto-iterate loop
  // Write broken code, run test, Copilot fixes, rerun
  // ============================================================
  it("Scenario 3: auto-fix loop -- broken code -> fix -> pass", async () => {
    // Isolate in own dir to avoid cached module artifacts
    const S3 = join(TMP, "s3");
    mkdirSync(S3, { recursive: true });
    writeFileSync(join(S3, "package.json"), '{"type":"module"}');
    process.chdir(S3);

    const send = simulatedCopilot([
      // Turn 1: Copilot writes code with a bug and a test script
      `<WRITE path="greet.js">
export function greet(name) {
  return "Hello, " + nama;
}
</WRITE>

<WRITE path="run-test.js">
import { greet } from "./greet.js";
const result = greet("World");
if (result !== "Hello, World") {
  console.error("FAIL: got " + result);
  process.exit(1);
}
console.log("PASS");
</WRITE>

<RUN>node run-test.js</RUN>`,

      // Turn 2: Copilot sees the error and fixes it
      (prompt) => {
        assert.ok(
          prompt.includes("nama") ||
            prompt.includes("FAIL") ||
            prompt.includes("exit 1"),
          "error should be fed back: " + prompt.slice(0, 200),
        );
        return `I see the bug. Fixed:

<WRITE path="greet.js">
export function greet(name) {
  return "Hello, " + name;
}
</WRITE>

<RUN>node run-test.js</RUN>`;
      },
    ]);

    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "Create a greet function and test it",
      history,
      yolo: true,
      buildPrompt,
      maxIterations: 5,
    });

    // Final file should have the fix
    process.chdir(TMP); // restore for other scenarios
    const content = readFileSync(join(S3, "greet.js"), "utf-8");
    assert.ok(content.includes('"Hello, " + name'), "bug should be fixed");
    assert.ok(!content.includes("nama"), "typo should be gone");

    // Last run should have passed
    const runs = results.filter((r) => r.type === "run");
    const lastRun = runs[runs.length - 1];
    assert.equal(
      lastRun.exitCode,
      0,
      `Last run should pass. Output: ${lastRun.output}`,
    );

    console.log(
      "    Scenario 3: bug fixed in",
      runs.length > 1 ? "2 iterations" : "1 iteration",
    );
  });

  // ============================================================
  // Scenario 4: Read existing file, analyze, modify
  // "Look at this file and refactor it"
  // ============================================================
  it("Scenario 4: read + refactor existing file", async () => {
    // Pre-create a file
    writeFileSync(
      join(TMP, "src", "utils.js"),
      `
export function double(x) { return x * 2; }
export function triple(x) { return x * 3; }
export function quadruple(x) { return x * 4; }
`,
    );

    const send = simulatedCopilot([
      // Turn 1: read the file
      '<READ path="src/utils.js"/>',
      // Turn 2: after seeing contents, refactor
      (prompt) => {
        assert.ok(
          prompt.includes("double") && prompt.includes("triple"),
          "file contents should be in context",
        );
        return `I see the pattern -- these can be generalized:

<WRITE path="src/utils.js">
export function multiply(x, factor) { return x * factor; }
export const double = (x) => multiply(x, 2);
export const triple = (x) => multiply(x, 3);
export const quadruple = (x) => multiply(x, 4);
</WRITE>

<RUN>node -e "import {double,triple,quadruple} from './src/utils.js'; console.log(double(5), triple(5), quadruple(5))"</RUN>`;
      },
    ]);

    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "Read src/utils.js and refactor the repetitive pattern",
      history,
      yolo: true,
      buildPrompt,
    });

    const content = readFileSync(join(TMP, "src", "utils.js"), "utf-8");
    assert.ok(
      content.includes("multiply"),
      "should have the generalized function",
    );

    const runResult = results.find((r) => r.type === "run" && r.exitCode === 0);
    assert.ok(runResult, "verification run should pass");
    assert.ok(
      runResult.output.includes("10") &&
        runResult.output.includes("15") &&
        runResult.output.includes("20"),
    );

    console.log("    Scenario 4: refactored and verified");
  });

  // ============================================================
  // Scenario 5: HTML + open (the pelican test, but correct)
  // ============================================================
  it("Scenario 5: create valid HTML and verify", async () => {
    const send = simulatedCopilot([
      `<WRITE path="bouncing-ball.html">
<!DOCTYPE html>
<html>
<head><title>Bouncing Ball</title></head>
<body>
<canvas id="c" width="400" height="300"></canvas>
<script>
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
let x = 200, y = 150, dx = 2, dy = 2, r = 15;
function draw() {
  ctx.clearRect(0, 0, 400, 300);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = '#3366ff';
  ctx.fill();
  if (x + r > 400 || x - r < 0) dx = -dx;
  if (y + r > 300 || y - r < 0) dy = -dy;
  x += dx; y += dy;
  requestAnimationFrame(draw);
}
draw();
</script>
</body>
</html>
</WRITE>

Validating the HTML:
<RUN>node -e "const fs=require('fs'); const h=fs.readFileSync('bouncing-ball.html','utf8'); console.log(h.includes('<!DOCTYPE') && h.includes('</html>') ? 'VALID' : 'INVALID')"</RUN>`,
    ]);

    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "Create an HTML page with a bouncing ball animation",
      history,
      yolo: true,
      buildPrompt,
    });

    assert.ok(existsSync(join(TMP, "bouncing-ball.html")));
    const html = readFileSync(join(TMP, "bouncing-ball.html"), "utf-8");
    assert.ok(html.includes("<!DOCTYPE html>"));
    assert.ok(html.includes("canvas"));
    assert.ok(html.includes("requestAnimationFrame"));

    const runResult = results.find((r) => r.type === "run");
    assert.ok(runResult.output.includes("VALID"));

    console.log("    Scenario 5: HTML created and validated");
  });

  // ============================================================
  // Scenario 6: PATCH an existing file (small edit)
  // ============================================================
  it("Scenario 6: patch existing file", async () => {
    writeFileSync(
      join(TMP, "config.json"),
      JSON.stringify(
        { name: "myapp", version: "1.0.0", debug: false },
        null,
        2,
      ),
    );

    const send = simulatedCopilot([
      `<PATCH path="config.json">
--- a/config.json
+++ b/config.json
@@ -1,4 +1,4 @@
 {
   "name": "myapp",
-  "version": "1.0.0",
+  "version": "1.1.0",
   "debug": false
</PATCH>

<RUN>node -e "const c=JSON.parse(require('fs').readFileSync('config.json','utf8')); console.log('version:', c.version)"</RUN>`,
    ]);

    const history = new ConversationHistory();
    const results = await runAgentLoop({
      sendMessage: send,
      userMessage: "Bump the version in config.json to 1.1.0",
      history,
      yolo: true,
      buildPrompt,
    });

    const config = JSON.parse(readFileSync(join(TMP, "config.json"), "utf-8"));
    assert.equal(config.version, "1.1.0");
    assert.equal(config.name, "myapp"); // unchanged

    const runResult = results.find((r) => r.type === "run");
    assert.ok(runResult.output.includes("1.1.0"));

    console.log("    Scenario 6: version bumped via PATCH");
  });

  // ============================================================
  // Scenario 7: Multi-turn conversation (the pelican problem)
  // Create -> user asks to check -> read + fix
  // ============================================================
  it("Scenario 7: create, user reports problem, fix", async () => {
    let turn = 0;
    const send = async (_cdp, prompt) => {
      turn++;
      if (turn === 1) {
        // Deliberately write broken SVG (missing closing >)
        return `<WRITE path="art.svg">
<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"
<circle cx="50" cy="50" r="40" fill="blue"/>
</svg>
</WRITE>`;
      }
      if (turn === 2) {
        // User said it's broken, read it
        return '<READ path="art.svg"/>';
      }
      if (turn === 3) {
        // After reading, fix it
        assert.ok(
          prompt.includes('<svg width="100"'),
          "should see file content",
        );
        return `I see the issue -- the opening \`<svg>\` tag is missing its closing \`>\`. Fixed:

<WRITE path="art.svg">
<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg">
<circle cx="50" cy="50" r="40" fill="blue"/>
</svg>
</WRITE>`;
      }
      return "All fixed!";
    };

    const history = new ConversationHistory();

    // Turn 1: create
    await runAgentLoop({
      sendMessage: send,
      userMessage: "create a blue circle SVG",
      history,
      yolo: true,
      buildPrompt,
    });
    assert.ok(existsSync(join(TMP, "art.svg")));

    // Turn 2: user reports problem
    await runAgentLoop({
      sendMessage: send,
      userMessage: "it doesn't render, have a look and fix it",
      history,
      yolo: true,
      buildPrompt,
    });

    // File should now be fixed
    const svg = readFileSync(join(TMP, "art.svg"), "utf-8");
    assert.ok(
      svg.includes('xmlns="http://www.w3.org/2000/svg">'),
      "should have closing >",
    );

    console.log("    Scenario 7: SVG fixed after user report");
  });

  it("cleanup", () => {
    process.chdir(origCwd);
    rmSync(TMP, { recursive: true, force: true });
  });
});
