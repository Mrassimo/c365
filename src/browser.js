import { spawn, execSync } from "child_process";
import { existsSync, mkdirSync, unlinkSync, readFileSync } from "fs";
import { join } from "path";
import { homedir, platform } from "os";
import { createServer } from "net";
import http from "http";
import { CDPSession } from "./cdp.js";

const CONFIG_DIR = join(homedir(), ".c365");
const PROFILE_DIR = join(CONFIG_DIR, "browser-profile");

const BROWSER_CANDIDATES = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
  linux: ["google-chrome", "microsoft-edge", "chromium-browser", "chromium"],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
};

function findBrowser() {
  const os = platform();
  const candidates = BROWSER_CANDIDATES[os] || BROWSER_CANDIDATES.linux;

  for (const bin of candidates) {
    if (bin.includes("/") || bin.includes("\\")) {
      if (existsSync(bin)) return bin;
    } else {
      try {
        const which = os === "win32" ? "where" : "which";
        execSync(`${which} "${bin}" 2>/dev/null`, { encoding: "utf-8" });
        return bin;
      } catch {
        /* not found */
      }
    }
  }
  throw new Error("No browser found. Install Google Chrome or Microsoft Edge.");
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

/** Kill any orphaned Chrome processes using our profile directory. */
function killOrphanedBrowsers() {
  try {
    // Find and kill processes using our profile dir
    const escaped = PROFILE_DIR.replace(/[/\\]/g, ".");
    execSync(`pkill -f "user-data-dir=${PROFILE_DIR}" 2>/dev/null || true`, {
      encoding: "utf-8",
      timeout: 3000,
    });
  } catch {
    /* ignore */
  }
  // Also clean lock files
  for (const name of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
    try {
      const p = join(PROFILE_DIR, name);
      if (existsSync(p)) unlinkSync(p);
    } catch {
      /* ignore */
    }
  }
}

function isFirstRun() {
  return !existsSync(join(PROFILE_DIR, "Default"));
}

/**
 * Launch browser and return { proc, port, headless }.
 * First run = visible (for sign-in). After that = headless.
 */
export async function launchBrowser(forceVisible = false) {
  const bin = findBrowser();
  if (!existsSync(PROFILE_DIR)) mkdirSync(PROFILE_DIR, { recursive: true });

  // Kill any orphaned browsers from crashed sessions
  killOrphanedBrowsers();
  await sleep(300);

  const firstRun = isFirstRun();
  const headless = !firstRun && !forceVisible;
  const port = await findFreePort();

  const args = [
    `--user-data-dir=${PROFILE_DIR}`,
    `--remote-debugging-port=${port}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-translate",
    "--password-store=basic",
  ];

  if (headless) {
    args.push("--headless=new", "--disable-gpu");
  }

  args.push("about:blank");

  const proc = spawn(bin, args, {
    stdio: ["ignore", "ignore", "pipe"],
    detached: false,
  });

  let stderr = "";
  proc.stderr?.on("data", (chunk) => {
    stderr += chunk.toString();
    if (stderr.length > 4000) stderr = stderr.slice(-4000);
  });

  // Poll for DevTools readiness
  let lastErr;
  const startedAt = Date.now();

  while (Date.now() - startedAt < 15_000) {
    await sleep(300);

    if (proc.exitCode !== null) {
      throw new Error(
        `Browser exited (code ${proc.exitCode}). ${stderr.trim().split("\n").pop() || ""}`,
      );
    }

    try {
      await httpGetJSON(`http://127.0.0.1:${port}/json/version`, 500);
      return { proc, port, headless };
    } catch (err) {
      lastErr = err;
    }
  }

  proc.kill("SIGKILL");
  throw new Error(
    `Browser did not start in 15s (port ${port}): ${lastErr?.message}`,
  );
}

/**
 * Connect to browser via CDP. Retries until a page target appears.
 */
export async function connectCDP(port) {
  let lastErr;
  const startedAt = Date.now();

  while (Date.now() - startedAt < 6_000) {
    try {
      const targets = await httpGetJSON(
        `http://127.0.0.1:${port}/json/list`,
        500,
      );
      const page = targets.find((t) => t.type === "page");
      if (!page) {
        lastErr = new Error("No page target yet");
        await sleep(300);
        continue;
      }

      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("WebSocket timeout")),
          3000,
        );
        ws.addEventListener("open", () => {
          clearTimeout(timeout);
          resolve();
        });
        ws.addEventListener("error", (e) => {
          clearTimeout(timeout);
          reject(e.error || new Error("WebSocket error"));
        });
      });

      const cdp = new CDPSession(ws);
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      return cdp;
    } catch (err) {
      lastErr = err;
      await sleep(300);
    }
  }
  throw new Error(`CDP connect failed (port ${port}): ${lastErr?.message}`);
}

function httpGetJSON(url, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error(`Bad JSON: ${body.slice(0, 200)}`));
        }
      });
    });
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      reject(new Error("timeout"));
    });
  });
}

/**
 * Gracefully close browser via CDP, then kill process.
 */
export async function closeBrowser(proc, cdp) {
  if (!proc) return;
  if (cdp) {
    try {
      await cdp.send("Browser.close");
    } catch {
      /* ignore */
    }
  }
  await new Promise((resolve) => {
    const timeout = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        /* dead */
      }
      resolve();
    }, 5000);
    proc.on("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
    try {
      proc.kill("SIGTERM");
    } catch {
      /* dead */
    }
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
