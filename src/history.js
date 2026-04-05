/**
 * In-memory conversation history with autocompact support.
 * Tracks user/assistant messages and compacts older messages
 * into a summary when approaching character limits.
 */
export class ConversationHistory {
  constructor(options = {}) {
    this.messages = [];
    this.maxChars = options.maxChars ?? 30_000;
    this.keepRecent = options.keepRecent ?? 6;
  }

  get length() {
    return this.messages.length;
  }

  addUser(content) {
    this.messages.push({ role: "user", content, timestamp: Date.now() });
  }

  addAssistant(content) {
    this.messages.push({ role: "assistant", content, timestamp: Date.now() });
  }

  getMessages() {
    return this.messages;
  }

  getLastResponse() {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      if (this.messages[i].role === "assistant") {
        return this.messages[i].content;
      }
    }
    return "";
  }

  estimatedChars() {
    return this.messages.reduce((sum, m) => sum + m.content.length, 0);
  }

  /**
   * Compact older messages into a summary, preserving the most recent ones.
   * Only runs if estimatedChars exceeds maxChars.
   */
  compact() {
    if (this.estimatedChars() <= this.maxChars) return;

    const keep = Math.min(this.keepRecent, this.messages.length);
    const toCompact = this.messages.slice(0, this.messages.length - keep);
    const preserved = this.messages.slice(this.messages.length - keep);

    if (toCompact.length === 0) return;

    // Build summary of compacted messages
    const summaryParts = [];
    const files = new Set();
    const commands = [];

    for (const msg of toCompact) {
      // Extract file references
      const fileMatches = msg.content.match(/`([^`]+\.\w+)`/g);
      if (fileMatches) {
        fileMatches.forEach((f) => files.add(f.replace(/`/g, "")));
      }

      // Extract command outputs
      const cmdMatch = msg.content.match(/=== COMMAND OUTPUT: (.+?) ===/);
      if (cmdMatch) commands.push(cmdMatch[1]);

      // Keep abbreviated version of each exchange
      if (msg.role === "user") {
        const short =
          msg.content.length > 80
            ? msg.content.slice(0, 80) + "..."
            : msg.content;
        summaryParts.push(`User: ${short}`);
      } else {
        const short =
          msg.content.length > 120
            ? msg.content.slice(0, 120) + "..."
            : msg.content;
        summaryParts.push(`Assistant: ${short}`);
      }
    }

    let summary = "[Conversation summary]\n";
    if (files.size > 0) {
      summary += `Files discussed: ${[...files].join(", ")}\n`;
    }
    if (commands.length > 0) {
      summary += `Commands run: ${commands.join(", ")}\n`;
    }
    summary += summaryParts.join("\n");

    this.messages = [
      { role: "assistant", content: summary, timestamp: Date.now() },
      ...preserved,
    ];
  }
}
