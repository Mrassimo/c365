#!/usr/bin/env node

import { launchBrowser, connectCDP, closeBrowser } from "../src/browser.js";
import {
  navigateToCopilot,
  waitForSignIn,
  selectModel,
} from "../src/copilot.js";
import { startRepl, projectDir } from "../src/repl.js";
import { listSessions } from "../src/session.js";
import { dim, green, red, yellow } from "../src/ui.js";

const args = process.argv.slice(2);
const yolo = args.includes("--yolo");
const continueFlag = args.includes("--continue") || args.includes("-c");
const modelIdx = args.indexOf("--model");
const modelArg = modelIdx !== -1 ? args[modelIdx + 1] : null;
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

  process.stdout.write(dim("c365 starting..."));

  try {
    browser = await launchBrowser();
    cdp = await connectCDP(browser.port);
  } catch (err) {
    await closeBrowser(browser?.proc);
    console.error(red(`\nFailed to launch browser: ${err.message}`));
    process.exit(1);
  }

  let result = await navigateToCopilot(cdp);

  if (result.status === "login") {
    if (browser.headless) {
      await closeBrowser(browser.proc, cdp);
      process.stdout.write(yellow(" sign-in required..."));
      try {
        browser = await launchBrowser(true);
        cdp = await connectCDP(browser.port);
        result = await navigateToCopilot(cdp);
      } catch (err) {
        await closeBrowser(browser?.proc);
        console.error(red(`\nFailed: ${err.message}`));
        process.exit(1);
      }
    }

    if (result.status === "login") {
      console.log(
        yellow("\nSign in with your Microsoft account in the browser window."),
      );
      try {
        await waitForSignIn(cdp);
      } catch (err) {
        await closeBrowser(browser.proc, cdp);
        console.error(red(err.message));
        process.exit(1);
      }
    }
  }

  if (result.status === "blocked") {
    await closeBrowser(browser.proc, cdp);
    console.error(red(`\n${result.message}`));
    process.exit(1);
  }

  // Switch model if requested
  if (modelArg) {
    await selectModel(cdp, modelArg);
    console.log(` ${green("ready.")} (${modelArg} mode)\n`);
  } else {
    console.log(` ${green("ready.")}\n`);
  }

  let resumeId = resumeArg || null;
  if (continueFlag && !resumeId) {
    const projDir = projectDir();
    const sessions = listSessions(projDir);
    if (sessions.length > 0) resumeId = sessions[0].id;
  }

  await startRepl(cdp, { yolo, resumeId });
}

main().catch(async (err) => {
  console.error(red(`\nFatal: ${err.message}`));
  process.exit(1);
});
