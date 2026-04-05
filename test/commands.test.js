import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseCommands, validatePath } from "../src/commands.js";

describe("parseCommands", () => {
  describe("basic tags", () => {
    it("parses WRITE tag", () => {
      const cmds = parseCommands(
        '<WRITE path="src/hello.py">print("hi")</WRITE>',
      );
      assert.equal(cmds.length, 1);
      assert.equal(cmds[0].type, "write");
      assert.equal(cmds[0].path, "src/hello.py");
      assert.equal(cmds[0].content, 'print("hi")');
    });

    it("parses RUN tag", () => {
      const cmds = parseCommands("<RUN>npm test</RUN>");
      assert.equal(cmds.length, 1);
      assert.equal(cmds[0].type, "run");
      assert.equal(cmds[0].command, "npm test");
    });

    it("parses READ self-closing tag", () => {
      const cmds = parseCommands('<READ path="src/hello.py"/>');
      assert.equal(cmds.length, 1);
      assert.equal(cmds[0].type, "read");
      assert.equal(cmds[0].path, "src/hello.py");
    });

    it("parses READ with closing tag", () => {
      const cmds = parseCommands('<READ path="src/hello.py"></READ>');
      assert.equal(cmds.length, 1);
      assert.equal(cmds[0].type, "read");
    });

    it("parses PATCH tag", () => {
      const diff = "--- a/x.py\n+++ b/x.py\n@@ -1 +1 @@\n-old\n+new";
      const cmds = parseCommands(`<PATCH path="x.py">${diff}</PATCH>`);
      assert.equal(cmds.length, 1);
      assert.equal(cmds[0].type, "patch");
      assert.equal(cmds[0].path, "x.py");
      assert.ok(cmds[0].content.includes("-old"));
      assert.ok(cmds[0].content.includes("+new"));
    });
  });

  describe("multiple commands", () => {
    it("extracts multiple commands in order", () => {
      const text = `Here's the fix:
<WRITE path="a.js">const a = 1;</WRITE>
Now let's test:
<RUN>node a.js</RUN>
And read the config:
<READ path="config.json"/>`;
      const cmds = parseCommands(text);
      assert.equal(cmds.length, 3);
      assert.equal(cmds[0].type, "write");
      assert.equal(cmds[1].type, "run");
      assert.equal(cmds[2].type, "read");
    });

    it("preserves command order", () => {
      const text =
        '<RUN>echo 1</RUN><WRITE path="x">y</WRITE><RUN>echo 2</RUN>';
      const cmds = parseCommands(text);
      assert.equal(cmds[0].command, "echo 1");
      assert.equal(cmds[1].path, "x");
      assert.equal(cmds[2].command, "echo 2");
    });
  });

  describe("mixed with natural language", () => {
    it("extracts from explanation text", () => {
      const text = `I see the problem. The variable is undefined because you forgot to import it.

Here's the fix:

<WRITE path="src/app.js">
import { helper } from './helper.js';

export function main() {
  return helper();
}
</WRITE>

That should resolve the error. Let me verify:

<RUN>node src/app.js</RUN>

If that works, we're done.`;
      const cmds = parseCommands(text);
      assert.equal(cmds.length, 2);
      assert.equal(cmds[0].type, "write");
      assert.ok(cmds[0].content.includes("import { helper }"));
      assert.equal(cmds[1].type, "run");
      assert.equal(cmds[1].command, "node src/app.js");
    });
  });

  describe("WRITE content edge cases", () => {
    it("preserves newlines and indentation", () => {
      const cmds = parseCommands(
        '<WRITE path="x.py">def foo():\n    return 1\n\ndef bar():\n    return 2</WRITE>',
      );
      assert.ok(cmds[0].content.includes("    return 1"));
      assert.ok(cmds[0].content.includes("\n\ndef bar():"));
    });

    it("handles HTML/JSX inside WRITE", () => {
      const cmds = parseCommands(
        '<WRITE path="App.tsx"><div className="app"><h1>Hello</h1></div></WRITE>',
      );
      assert.equal(cmds.length, 1);
      assert.ok(cmds[0].content.includes("<div"));
      assert.ok(cmds[0].content.includes("</div>"));
    });

    it("handles markdown fences inside WRITE", () => {
      const cmds = parseCommands(
        '<WRITE path="README.md"># Title\n\n```js\nconsole.log("hi");\n```\n</WRITE>',
      );
      assert.equal(cmds.length, 1);
      assert.ok(cmds[0].content.includes("```js"));
    });

    it("handles empty WRITE", () => {
      const cmds = parseCommands('<WRITE path="empty.txt"></WRITE>');
      assert.equal(cmds.length, 1);
      assert.equal(cmds[0].content, "");
    });
  });

  describe("path handling", () => {
    it("handles single-quoted paths", () => {
      const cmds = parseCommands("<WRITE path='src/hello.py'>code</WRITE>");
      assert.equal(cmds[0].path, "src/hello.py");
    });

    it("rejects path traversal", () => {
      const cmds = parseCommands('<WRITE path="../../etc/passwd">bad</WRITE>');
      assert.equal(cmds.length, 0);
    });

    it("rejects absolute paths", () => {
      const cmds = parseCommands('<WRITE path="/etc/passwd">bad</WRITE>');
      assert.equal(cmds.length, 0);
    });

    it("rejects lowercase Windows absolute paths", () => {
      assert.equal(validatePath("c:\\Windows\\system32\\file.txt"), false);
    });

    it("rejects paths that normalize to escape cwd", () => {
      assert.equal(validatePath("foo/../../etc/passwd"), false);
    });

    it("accepts normal relative paths", () => {
      assert.equal(validatePath("src/hello.py"), true);
    });
  });

  describe("malformed input", () => {
    it("returns empty array for no commands", () => {
      assert.deepEqual(parseCommands("Just some text, no commands."), []);
    });

    it("skips unclosed tags", () => {
      const cmds = parseCommands(
        '<WRITE path="x.py">content but no closing tag',
      );
      assert.equal(cmds.length, 0);
    });

    it("skips WRITE without path", () => {
      const cmds = parseCommands("<WRITE>no path</WRITE>");
      assert.equal(cmds.length, 0);
    });

    it("returns valid commands even when some are malformed", () => {
      const text =
        '<WRITE path="good.js">ok</WRITE>\n<WRITE>bad</WRITE>\n<RUN>echo hi</RUN>';
      const cmds = parseCommands(text);
      assert.equal(cmds.length, 2);
      assert.equal(cmds[0].path, "good.js");
      assert.equal(cmds[1].command, "echo hi");
    });

    it("does not throw on garbled input", () => {
      assert.doesNotThrow(() => parseCommands("<<<>>>WRITE<<<path="));
      assert.doesNotThrow(() => parseCommands(""));
      assert.doesNotThrow(() => parseCommands(null));
    });
  });
});
