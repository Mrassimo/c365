#!/usr/bin/env node

import { launchBrowser, connectCDP, closeBrowser } from "../src/browser.js";
import { navigateToCopilot, waitForSignIn } from "../src/copilot.js";
import { startRepl } from "../src/repl.js";
import { listSessions } from "../src/session.js";
import { join } from "path";
import { homedir } from "os";

const args = process.argv.slice(2);
const yolo = args.includes("--yolo");
const continueFlag = args.includes("--continue") || args.includes("-c");
const resumeIdx = args.indexOf("--resume");
const resumeArg = resumeIdx !== -1 ? args[resumeIdx + 1] : null;

async function main() {
  let browser, cdp;

  const cleanup = async () => {
    await closeBrowser(browser?.proc, cdp);
    process.exit(0);
  };
  process.on("SIGINT", () => cleanup());
  process.on("SIGTERM", () => cleanup());

  process.stdout.write("c365 starting...");

  try {
    browser = await launchBrowser();
    cdp = await connectCDP(browser.port);
  } catch (err) {
    await closeBrowser(browser?.proc);
    console.error(`\nFailed to launch browser: ${err.message}`);
    process.exit(1);
  }

  let result = await navigateToCopilot(cdp);

  if (result.status === "login") {
    if (browser.headless) {
      await closeBrowser(browser.proc, cdp);
      process.stdout.write(" sign-in required...");
      try {
        browser = await launchBrowser(true);
        cdp = await connectCDP(browser.port);
        result = await navigateToCopilot(cdp);
      } catch (err) {
        await closeBrowser(browser?.proc);
        console.error(`\nFailed: ${err.message}`);
        process.exit(1);
      }
    }

    if (result.status === "login") {
      console.log(
        "\nSign in with your Microsoft account in the browser window.",
      );
      try {
        await waitForSignIn(cdp);
      } catch (err) {
        await closeBrowser(browser.proc, cdp);
        console.error(err.message);
        process.exit(1);
      }
    }
  }

  if (result.status === "blocked") {
    await closeBrowser(browser.proc, cdp);
    console.error(`\n${result.message}`);
    process.exit(1);
  }

  console.log(" ready.\n");

  let resumeId = resumeArg || null;
  if (continueFlag && !resumeId) {
    const encoded = process.cwd().replace(/[^a-zA-Z0-9]/g, "-");
    const projDir = join(homedir(), ".c365", "projects", encoded);
    const sessions = listSessions(projDir);
    if (sessions.length > 0) resumeId = sessions[0].id;
  }

  await startRepl(cdp, { yolo, resumeId });
}

main().catch(async (err) => {
  console.error(`\nFatal: ${err.message}`);
  process.exit(1);
});
