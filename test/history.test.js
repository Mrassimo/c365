import { describe, it } from "node:test";
import assert from "node:assert/strict";

// TDD — this module doesn't exist yet
import { ConversationHistory } from "../src/history.js";

describe("ConversationHistory", () => {
  describe("basic operations", () => {
    it("starts empty", () => {
      const h = new ConversationHistory();
      assert.equal(h.length, 0);
      assert.deepEqual(h.getMessages(), []);
    });

    it("adds user and assistant messages", () => {
      const h = new ConversationHistory();
      h.addUser("fix the bug");
      h.addAssistant("Here is the fix:\n```js\ncode\n```");
      assert.equal(h.length, 2);
    });

    it("returns messages in order", () => {
      const h = new ConversationHistory();
      h.addUser("msg1");
      h.addAssistant("resp1");
      h.addUser("msg2");
      const msgs = h.getMessages();
      assert.equal(msgs[0].role, "user");
      assert.equal(msgs[0].content, "msg1");
      assert.equal(msgs[1].role, "assistant");
      assert.equal(msgs[2].role, "user");
      assert.equal(msgs[2].content, "msg2");
    });
  });

  describe("context estimation", () => {
    it("estimates character count", () => {
      const h = new ConversationHistory();
      h.addUser("hello world"); // 11 chars
      assert.ok(h.estimatedChars() >= 11);
    });

    it("grows with each message", () => {
      const h = new ConversationHistory();
      h.addUser("a");
      const before = h.estimatedChars();
      h.addAssistant("b".repeat(1000));
      assert.ok(h.estimatedChars() > before);
    });
  });

  describe("autocompact", () => {
    it("compacts when over character limit", () => {
      const h = new ConversationHistory({ maxChars: 200 });
      // Add many messages to exceed limit
      for (let i = 0; i < 20; i++) {
        h.addUser(`Message number ${i} with some padding text to fill space`);
        h.addAssistant(`Response ${i} with even more padding to use up chars`);
      }

      const beforeCount = h.length;
      const beforeChars = h.estimatedChars();
      h.compact();

      // Should have fewer messages after compacting
      const msgs = h.getMessages();
      assert.ok(
        msgs.length < beforeCount,
        `should have fewer messages: ${msgs.length} < ${beforeCount}`,
      );
      // Most recent messages should be preserved
      const last = msgs[msgs.length - 1];
      assert.ok(
        last.content.includes("19") || last.content.includes("Response"),
        "recent messages preserved",
      );
    });

    it("preserves the last N messages during compact", () => {
      const h = new ConversationHistory({ maxChars: 100, keepRecent: 4 });
      for (let i = 0; i < 10; i++) {
        h.addUser(`msg-${i}`);
        h.addAssistant(`resp-${i}`);
      }

      h.compact();
      const msgs = h.getMessages();

      // Last 4 messages should be intact
      const lastFour = msgs.slice(-4);
      assert.ok(
        lastFour.some(
          (m) => m.content.includes("msg-9") || m.content.includes("resp-9"),
        ),
        "most recent message should be preserved",
      );
    });

    it("does nothing when under limit", () => {
      const h = new ConversationHistory({ maxChars: 10000 });
      h.addUser("short message");
      h.addAssistant("short response");

      const before = h.length;
      h.compact();
      assert.equal(h.length, before, "should not compact when under limit");
    });
  });

  describe("getLastResponse", () => {
    it("returns the last assistant message", () => {
      const h = new ConversationHistory();
      h.addUser("q1");
      h.addAssistant("a1");
      h.addUser("q2");
      h.addAssistant("a2");
      assert.equal(h.getLastResponse(), "a2");
    });

    it("returns empty string when no responses", () => {
      const h = new ConversationHistory();
      assert.equal(h.getLastResponse(), "");
    });
  });
});
