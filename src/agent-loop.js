import { parseCommands } from "./commands.js";
import { executeCommand } from "./command-executor.js";
import { green, red, cyan, gray } from "./ui.js";

/**
 * Run the agent loop: send message to Copilot, parse commands,
 * execute them, feed results back, iterate until done or max iterations.
 *
 * Options:
 *   sendMessage(cdp, prompt) - function to send message to Copilot
 *   userMessage - the user's original request
 *   history - ConversationHistory instance
 *   contextFiles - array of file paths for context
 *   yolo - skip confirmations
 *   maxIterations - max feedback loops (default 5)
 *   confirm - async (cmd) => boolean, for non-yolo mode
 *   buildPrompt - function to build the full prompt
 *   cdp - CDP session (passed to sendMessage)
 */
export async function runAgentLoop(options) {
  const {
    sendMessage,
    userMessage,
    history,
    yolo = false,
    maxIterations = 5,
    confirm,
    buildPrompt,
    contextFiles = [],
    cdp,
  } = options;

  const allResults = [];
  let lastResults = null;
  let iteration = 0;

  while (iteration < maxIterations) {
    iteration++;

    // Build prompt
    let prompt;
    if (iteration === 1) {
      prompt = buildPrompt
        ? buildPrompt(userMessage, contextFiles, null, lastResults)
        : userMessage;
    } else {
      // Feed results back
      const feedback = formatResults(lastResults);
      prompt = buildPrompt
        ? buildPrompt(feedback, contextFiles, null, lastResults)
        : feedback;
    }

    // Send to Copilot
    history.addUser(iteration === 1 ? userMessage : "[agent iteration]");
    const response = await sendMessage(cdp, prompt);
    history.addAssistant(response);

    // Parse commands
    const commands = parseCommands(response);
    if (commands.length === 0) break;

    // Execute commands
    const turnResults = [];
    for (const cmd of commands) {
      // Confirmation for write/run (not read)
      if (
        !yolo &&
        confirm &&
        (cmd.type === "write" || cmd.type === "run" || cmd.type === "patch")
      ) {
        const ok = await confirm(cmd);
        if (!ok) {
          turnResults.push({ ...cmd, success: false, skipped: true });
          continue;
        }
      }

      const result = await executeCommand(cmd);
      turnResults.push(result);

      // Log
      if (result.type === "write") {
        console.log(
          `  ${result.success ? green("wrote") : red("FAILED")} ${result.path}`,
        );
      } else if (result.type === "run") {
        const label = result.exitCode === 0 ? green("ran:") : red("ran:");
        console.log(
          `  ${label} ${result.command} ${gray(`(exit ${result.exitCode})`)}`,
        );
        if (result.output) {
          const lines = result.output.trim().split("\n");
          const preview = lines.slice(0, 5).join("\n");
          console.log(preview);
          if (lines.length > 5)
            console.log(gray(`  ... (${lines.length - 5} more lines)`));
        }
      } else if (result.type === "read") {
        console.log(
          `  ${cyan("read")} ${result.path} ${gray(result.success ? `(${result.content.length} chars)` : "(failed)")}`,
        );
      } else if (result.type === "patch") {
        console.log(
          `  ${result.success ? green("patched") : red("FAILED patch")} ${result.path}`,
        );
      }
    }

    allResults.push(...turnResults);
    lastResults = turnResults;

    // Check if we should iterate: only if a RUN failed
    const hasFailedRun = turnResults.some(
      (r) => r.type === "run" && r.exitCode !== 0,
    );
    const hasReadResults = turnResults.some(
      (r) => r.type === "read" && r.success,
    );

    // Stop if: all runs succeeded and no reads need follow-up
    if (!hasFailedRun && !hasReadResults) break;

    // If reads happened, feed back once then stop
    if (hasReadResults && !hasFailedRun) {
      // One more turn to process the read results
      const readFeedback = formatResults(turnResults);
      const followUp = buildPrompt
        ? buildPrompt(readFeedback, contextFiles, null, turnResults)
        : readFeedback;
      history.addUser("[read results]");
      const followUpResponse = await sendMessage(cdp, followUp);
      history.addAssistant(followUpResponse);

      const followUpCmds = parseCommands(followUpResponse);
      for (const cmd of followUpCmds) {
        if (
          !yolo &&
          confirm &&
          (cmd.type === "write" || cmd.type === "run" || cmd.type === "patch")
        ) {
          const ok = await confirm(cmd);
          if (!ok) continue;
        }
        const result = await executeCommand(cmd);
        allResults.push(result);
        if (result.type === "write")
          console.log(`  ${green("wrote")} ${result.path}`);
        if (result.type === "run")
          console.log(
            `  ${result.exitCode === 0 ? green("ran:") : red("ran:")} ${result.command} ${gray(`(exit ${result.exitCode})`)}`,
          );
      }
      break;
    }
  }

  // Compact history if needed
  history.compact();

  return allResults;
}

function formatResults(results) {
  if (!results || results.length === 0) return "";

  const parts = ["Command results:"];
  for (const r of results) {
    if (r.type === "write") {
      parts.push(`WRITE ${r.path}: ${r.success ? "OK" : "FAILED: " + r.error}`);
    } else if (r.type === "run") {
      parts.push(`RUN ${r.command}: exit ${r.exitCode}`);
      if (r.output) parts.push(r.output.slice(0, 2000));
    } else if (r.type === "read") {
      if (r.success) {
        parts.push(`READ ${r.path}:\n${r.content}`);
      } else {
        parts.push(`READ ${r.path}: FAILED: ${r.error}`);
      }
    } else if (r.type === "patch") {
      parts.push(`PATCH ${r.path}: ${r.success ? "OK" : "FAILED: " + r.error}`);
    }
  }
  return parts.join("\n");
}
