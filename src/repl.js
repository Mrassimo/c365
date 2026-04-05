import { createInterface } from "readline";
import { relative } from "path";
import { homedir } from "os";
import { join } from "path";
import { createHash } from "crypto";
import { sendMessage, selectModel } from "./copilot.js";
import { expandGlob, buildPrompt } from "./context.js";
import { runAgentLoop } from "./agent-loop.js";
import { executeCommand } from "./command-executor.js";
import {
  createSession,
  saveMessage,
  loadSession,
  listSessions,
} from "./session.js";
import { ConversationHistory } from "./history.js";
import { cyan, gray, green, red, yellow, spinner } from "./ui.js";
import { completer } from "./completions.js";
import { gitStatus, gitDiff, gitCommit } from "./git.js";
import { grepFiles } from "./search.js";
import { recordSnapshot, undoLast, undoCount } from "./undo.js";

export function projectDir(cwd) {
  const dir = cwd || process.cwd();
  const hash = createHash("sha256").update(dir).digest("hex").slice(0, 16);
  return join(homedir(), ".c365", "projects", hash);
}

export async function startRepl(cdp, options = {}) {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: cyan("c365> "),
    completer,
  });

  let contextFiles = [];
  const { yolo = false, resumeId = null } = options;

  const projDir = projectDir();
  const history = new ConversationHistory();
  let session;

  if (resumeId) {
    const loaded = loadSession(projDir, resumeId);
    if (loaded && loaded.cwd && loaded.cwd !== process.cwd()) {
      console.log(
        `Warning: session was created in ${loaded.cwd}, but current directory is ${process.cwd()}. Skipping resume.`,
      );
      session = createSession(projDir, process.cwd());
    } else if (loaded) {
      session = { id: loaded.id, createdAt: loaded.createdAt, cwd: loaded.cwd };
      for (const msg of loaded.messages) {
        if (msg.type === "user") history.addUser(msg.message);
        else if (msg.type === "assistant") history.addAssistant(msg.message);
        if (msg.contextFiles)
          contextFiles = msg.contextFiles.map((f) => join(process.cwd(), f));
      }
      console.log(`Resumed session (${loaded.messages.length} messages)\n`);
    } else {
      session = createSession(projDir, process.cwd());
    }
  } else {
    session = createSession(projDir, process.cwd());
  }

  const confirmFn = yolo
    ? null
    : async (cmd) => {
        const desc =
          cmd.type === "write"
            ? `Write ${cmd.path}`
            : cmd.type === "run"
              ? `Run: ${cmd.command}`
              : cmd.type === "patch"
                ? `Patch ${cmd.path}`
                : cmd.type;
        const answer = await question(rl, yellow(`  ${desc}? [Y/n] `));
        return answer.toLowerCase() !== "n";
      };

  function showHelp() {
    const cmds = [
      ["/add <file|glob>", "Add file(s) to context"],
      ["/ls", "List context files"],
      ["/clear", "Clear context"],
      ["/run <command>", "Run a shell command"],
      ["/grep <pattern>", "Search codebase"],
      ["/diff [file]", "Show git diff"],
      ["/status", "Show git status"],
      ["/commit <msg>", "Git commit all changes"],
      ["/undo", "Undo last file write"],
      ["/model <mode>", "Switch model (smart/think)"],
      ["/cls", "Clear screen"],
      ["/sessions", "List previous sessions"],
      ["/resume <id>", "Resume a session"],
      ["/history", "Show conversation summary"],
      ["/help", "Show this help"],
      ["/exit", "Quit"],
    ];
    const pad = 22;
    console.log("");
    for (const [cmd, desc] of cmds) {
      console.log(`  ${cyan(cmd.padEnd(pad))} ${gray(desc)}`);
    }
    console.log(
      `\n${gray("Type anything else to send as a prompt. Copilot will use")}`,
    );
    console.log(
      gray("<WRITE>, <RUN>, <READ>, <PATCH> tags to act on your machine."),
    );
    console.log(gray("Use --yolo flag to skip confirmations.\n"));
  }

  async function handleInput(line) {
    const input = line.trim();
    if (!input) return;

    if (input.startsWith("/add ")) {
      const patterns = input.slice(5).trim().split(/\s+/);
      let added = 0;
      for (const pattern of patterns) {
        for (const f of expandGlob(pattern)) {
          if (!contextFiles.includes(f)) {
            contextFiles.push(f);
            added++;
          }
        }
      }
      console.log(`Added ${added} file(s) (${contextFiles.length} total)`);
      return;
    }

    if (input === "/ls") {
      if (contextFiles.length === 0) {
        console.log("No files in context.");
      } else {
        contextFiles.forEach((f) =>
          console.log(`  ${relative(process.cwd(), f)}`),
        );
      }
      return;
    }

    if (input === "/clear") {
      contextFiles = [];
      console.log("Context cleared.");
      return;
    }

    if (input.startsWith("/run ")) {
      const cmd = input.slice(5).trim();
      const result = await executeCommand({ type: "run", command: cmd });
      console.log(result.output);
      if (result.exitCode !== 0) console.log(`Exit code: ${result.exitCode}`);
      return;
    }

    if (input === "/sessions") {
      const sessions = listSessions(projDir);
      if (sessions.length === 0) {
        console.log("No previous sessions.");
        return;
      }
      for (const s of sessions.slice(0, 10)) {
        const cur = s.id === session.id ? " *" : "";
        console.log(`  ${s.id.slice(0, 8)}  ${s.createdAt}${cur}`);
      }
      return;
    }

    if (input.startsWith("/resume ")) {
      const prefix = input.slice(8).trim();
      const sessions = listSessions(projDir);
      const match = sessions.find((s) => s.id.startsWith(prefix));
      if (!match) {
        console.log(`No session matching "${prefix}".`);
        return;
      }
      const loaded = loadSession(projDir, match.id);
      if (!loaded) {
        console.log("Failed to load.");
        return;
      }
      if (loaded.cwd && loaded.cwd !== process.cwd()) {
        console.log(
          `Warning: session was created in ${loaded.cwd}, but current directory is ${process.cwd()}. Skipping resume.`,
        );
        return;
      }
      session = { id: loaded.id, createdAt: loaded.createdAt, cwd: loaded.cwd };
      history.getMessages().length = 0;
      for (const msg of loaded.messages) {
        if (msg.type === "user") history.addUser(msg.message);
        else if (msg.type === "assistant") history.addAssistant(msg.message);
      }
      console.log(
        `Resumed ${match.id.slice(0, 8)} (${loaded.messages.length} messages)`,
      );
      return;
    }

    if (input.startsWith("/grep ")) {
      const parts = input.slice(6).trim().split(/\s+/);
      const pattern = parts[0];
      const glob = parts[1] || null;
      const results = grepFiles(pattern, glob);
      if (results.length === 0) {
        console.log(gray("No matches."));
      } else {
        for (const r of results.slice(0, 30)) {
          console.log(`  ${cyan(r.file)}${gray(":" + r.lineNum)} ${r.line}`);
        }
        if (results.length > 30)
          console.log(gray(`  ... ${results.length - 30} more`));
      }
      return;
    }

    if (input === "/status") {
      const r = gitStatus();
      console.log(r.output || gray("Not a git repository."));
      return;
    }

    if (input.startsWith("/diff")) {
      const file = input.slice(5).trim() || undefined;
      const r = gitDiff(file);
      console.log(r.output || gray("No changes."));
      return;
    }

    if (input.startsWith("/commit ")) {
      const msg = input.slice(8).trim();
      if (!msg) {
        console.log("Usage: /commit <message>");
        return;
      }
      const r = gitCommit(msg);
      if (r.exitCode === 0) console.log(green(r.output.trim()));
      else console.log(red(r.output.trim()));
      return;
    }

    if (input === "/undo") {
      const result = undoLast();
      if (!result) {
        console.log(gray("Nothing to undo."));
        return;
      }
      console.log(
        green(`Undid ${result.path}`) +
          (result.restored ? " (restored)" : " (deleted)"),
      );
      return;
    }

    if (input === "/cls") {
      console.clear();
      return;
    }

    if (input.startsWith("/model")) {
      const mode = input.slice(7).trim() || "smart";
      const ok = await selectModel(cdp, mode);
      if (ok) {
        console.log(green(`Switched to ${mode} mode`));
      } else {
        console.log(
          yellow(
            "Could not find model selector. Try switching manually in the browser.",
          ),
        );
      }
      return;
    }

    if (input === "/history") {
      const msgs = history.getMessages();
      if (msgs.length === 0) {
        console.log("No history yet.");
        return;
      }
      console.log(
        `${msgs.length} messages (${history.estimatedChars()} chars)`,
      );
      for (const m of msgs.slice(-6)) {
        const who = m.role === "user" ? "You" : "Copilot";
        const short =
          m.content.length > 100 ? m.content.slice(0, 100) + "..." : m.content;
        console.log(`  ${who}: ${short}`);
      }
      return;
    }

    if (input === "/help") {
      showHelp();
      return;
    }
    if (input === "/exit" || input === "/quit") {
      process.exit(0);
    }
    if (input.startsWith("/")) {
      console.log(`Unknown: ${input.split(" ")[0]}. /help`);
      return;
    }

    // Save user message
    saveMessage(projDir, session.id, {
      type: "user",
      message: input,
      contextFiles: contextFiles.map((f) => relative(process.cwd(), f)),
    });

    console.log("");

    try {
      const spin = spinner("thinking...");
      const results = await runAgentLoop({
        sendMessage: async (_, prompt) => {
          const resp = await sendMessage(cdp, prompt);
          spin.stop();
          return resp;
        },
        userMessage: input,
        history,
        contextFiles,
        yolo,
        confirm: confirmFn,
        buildPrompt,
        cdp,
        maxIterations: 5,
      });

      // Save assistant's last response
      const lastResp = history.getLastResponse();
      if (lastResp) {
        saveMessage(projDir, session.id, {
          type: "assistant",
          message: lastResp,
        });
      }

      if (results.length === 0) {
        // No commands -- just display the response
        console.log(lastResp);
      }
    } catch (err) {
      console.error(`Error: ${err.message}`);
    }

    console.log("");
  }

  rl.prompt();
  rl.on("line", async (line) => {
    try {
      await handleInput(line);
    } catch (err) {
      console.error(`Error: ${err.message}`);
    }
    rl.prompt();
  });
  rl.on("close", () => process.exit(0));
}

function question(rl, prompt) {
  return new Promise((resolve) => rl.question(prompt, resolve));
}
