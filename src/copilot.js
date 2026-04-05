import { sleep } from "./util.js";

const COPILOT_URL = "https://copilot.microsoft.com";

export async function navigateToCopilot(cdp) {
  await cdp.send("Page.navigate", { url: COPILOT_URL });

  for (let i = 0; i < 30; i++) {
    await sleep(500);
    try {
      const state = await cdp.evaluate("document.readyState");
      if (state === "complete" || state === "interactive") break;
    } catch {
      /* loading */
    }
  }

  await sleep(1500);

  const url = await cdp.evaluate("window.location.href");

  if (
    url.includes("login.microsoftonline.com") ||
    url.includes("login.live.com") ||
    url.includes("/login")
  ) {
    return { status: "login" };
  }

  if (url.includes("chrome-error://")) {
    return {
      status: "blocked",
      message: "Could not reach copilot.microsoft.com.",
    };
  }

  const bodyText = await cdp.evaluate(
    "document.body?.innerText?.slice(0, 300) || ''",
  );
  if (
    bodyText.includes("not yet available in your region") ||
    bodyText.includes("not available")
  ) {
    return { status: "login" };
  }

  await waitForChatInput(cdp, 5000);
  return { status: "ready" };
}

export async function waitForSignIn(cdp) {
  console.log("Sign in with your Microsoft account in the browser window.");
  for (let i = 0; i < 120; i++) {
    await sleep(2000);
    try {
      const url = await cdp.evaluate("window.location.href");
      if (
        url.includes("login.microsoftonline.com") ||
        url.includes("login.live.com")
      )
        continue;

      const bodyText = await cdp.evaluate(
        "document.body?.innerText?.slice(0, 300) || ''",
      );
      const hasInput = await cdp.evaluate(findChatInputJS());
      if (
        hasInput ||
        bodyText.includes("what should we") ||
        bodyText.includes("Message Copilot")
      ) {
        await sleep(1000);
        return true;
      }
      if (bodyText.includes("not available")) continue;
    } catch {
      /* navigating */
    }
  }
  throw new Error("Sign-in timed out.");
}

function findChatInputJS() {
  return `
    (function() {
      const candidates = [
        ...document.querySelectorAll('textarea:not([aria-hidden="true"])'),
        ...document.querySelectorAll('[role="textbox"]'),
        ...document.querySelectorAll('[contenteditable="true"]:not([aria-hidden="true"])'),
        ...document.querySelectorAll('#searchbox'),
      ];
      for (const el of candidates) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 50 && rect.height > 10 && el.offsetParent !== null) {
          return { tag: el.tagName, id: el.id || null };
        }
      }
      return null;
    })()
  `;
}

/**
 * Switch Copilot's model/thinking mode by clicking the model selector dropdown.
 * Modes: "smart" (default), "think" (extended thinking/reasoning)
 */
export async function selectModel(cdp, mode = "smart") {
  // Look for the model selector button (shows "Smart", "Creative", "Think", etc.)
  const clicked = await cdp.evaluate(`
    (function() {
      // Find buttons/dropdowns with model-related text
      const btns = document.querySelectorAll('button, [role="button"], [role="menuitem"]');
      for (const btn of btns) {
        const text = (btn.textContent || '').trim().toLowerCase();
        if (text.includes('smart') || text.includes('creative') || text.includes('think') || text.includes('precise')) {
          btn.click();
          return text;
        }
      }
      return null;
    })()
  `);

  if (!clicked) return false;
  await sleep(500);

  // Now click the target mode in the dropdown
  const modeText = mode.toLowerCase();
  const selected = await cdp.evaluate(`
    (function() {
      const items = document.querySelectorAll('[role="menuitem"], [role="option"], button, li');
      for (const item of items) {
        const text = (item.textContent || '').trim().toLowerCase();
        if (text.includes('${modeText}')) {
          item.click();
          return text;
        }
      }
      return null;
    })()
  `);

  await sleep(500);
  return !!selected;
}

async function waitForChatInput(cdp, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await cdp.evaluate(findChatInputJS())) return true;
    await sleep(500);
  }
  return false;
}

/**
 * Get a snapshot of all response texts currently on the page.
 * Used to detect when a NEW response appears after submitting.
 */
async function snapshotResponses(cdp) {
  return (
    (await cdp.evaluate(`
    (function() {
      const all = [];
      const selectors = [
        '[data-content="ai-message"]',
        '[data-testid="bot-response"]',
        '[role="article"]',
        '[class*="assistantMessage"]',
        '[class*="bot-response"]',
      ];
      for (const sel of selectors) {
        const els = document.querySelectorAll(sel);
        if (els.length > 0) {
          els.forEach(el => {
            const t = (el.innerText || el.textContent || '').trim();
            if (t) all.push(t);
          });
          return JSON.stringify({ count: els.length, lastText: all[all.length - 1]?.slice(0, 200) || '' });
        }
      }
      // Fallback: count markdown blocks
      const mds = document.querySelectorAll('[class*="markdown"], [class*="Markdown"]');
      if (mds.length > 0) {
        const last = mds[mds.length - 1];
        return JSON.stringify({ count: mds.length, lastText: (last.innerText || '').trim().slice(0, 200) });
      }
      return JSON.stringify({ count: 0, lastText: '' });
    })()
  `)) || '{"count":0,"lastText":""}'
  );
}

export async function sendMessage(cdp, text) {
  const inputInfo = await cdp.evaluate(findChatInputJS());
  if (!inputInfo) {
    const bodyText = await cdp.evaluate(
      "document.body?.innerText?.slice(0, 200) || ''",
    );
    throw new Error(`Chat input not found. Page: ${bodyText.slice(0, 120)}`);
  }

  // Snapshot BEFORE submitting so we can detect the NEW response
  let beforeSnap;
  try {
    beforeSnap = JSON.parse(await snapshotResponses(cdp));
  } catch {
    beforeSnap = { count: 0, lastText: "" };
  }

  // Focus input
  await cdp.evaluate(`
    (function() {
      const candidates = [
        ...document.querySelectorAll('textarea:not([aria-hidden="true"])'),
        ...document.querySelectorAll('[role="textbox"]'),
        ...document.querySelectorAll('[contenteditable="true"]:not([aria-hidden="true"])'),
        ...document.querySelectorAll('#searchbox'),
      ];
      for (const el of candidates) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 50 && rect.height > 10 && el.offsetParent !== null) {
          el.focus(); el.click(); return true;
        }
      }
      return false;
    })()
  `);

  await sleep(200);
  await cdp.send("Input.insertText", { text });
  await sleep(300);

  // Verify insertion
  const inserted = await cdp.evaluate(`
    (function() {
      const els = [
        ...document.querySelectorAll('textarea:not([aria-hidden="true"])'),
        ...document.querySelectorAll('[role="textbox"]'),
        ...document.querySelectorAll('[contenteditable="true"]:not([aria-hidden="true"])'),
      ];
      for (const el of els) {
        const val = el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' ? el.value : el.textContent;
        if (val && val.trim().length > 0) return true;
      }
      return false;
    })()
  `);

  if (!inserted) {
    // Fallback: native setter
    await cdp.evaluate(`
      (function() {
        const el = document.querySelector('textarea:not([aria-hidden="true"])') ||
                   document.querySelector('[role="textbox"]') ||
                   document.querySelector('[contenteditable="true"]:not([aria-hidden="true"])');
        if (!el) return;
        if (el.tagName === 'TEXTAREA') {
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
          if (setter) setter.call(el, el.value);
          el.dispatchEvent(new InputEvent('input', { bubbles: true, data: el.value, inputType: 'insertText' }));
        }
      })()
    `);
    await sleep(200);
  }

  // Submit
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
  });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
  });
  await sleep(800);

  // If Enter didn't work, try button
  const cleared = await cdp.evaluate(`
    (function() {
      const el = document.querySelector('textarea:not([aria-hidden="true"])') || document.querySelector('[role="textbox"]');
      if (!el) return true;
      const val = el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' ? el.value : el.textContent;
      return !val || val.trim().length === 0;
    })()
  `);

  if (!cleared) {
    await cdp.evaluate(`
      (function() {
        for (const sel of ['button[aria-label="Submit"]','button[aria-label="Send"]','button[type="submit"]','button[class*="send"]']) {
          const btn = document.querySelector(sel);
          if (btn && !btn.disabled) { btn.click(); return; }
        }
        const input = document.querySelector('textarea:not([aria-hidden="true"])') || document.querySelector('[role="textbox"]');
        if (input) {
          const parent = input.closest('form') || input.parentElement?.parentElement?.parentElement;
          if (parent) { const btn = parent.querySelector('button:not([disabled])'); if (btn) btn.click(); }
        }
      })()
    `);
  }

  return await collectResponse(cdp, beforeSnap);
}

/**
 * Poll for a NEW response that wasn't in the beforeSnap.
 */
async function collectResponse(cdp, beforeSnap) {
  await sleep(2000);

  let lastText = "";
  let stableCount = 0;

  for (let i = 0; i < 90; i++) {
    let text = "";
    try {
      text =
        (await cdp.evaluate(`
        (function() {
          const selectors = [
            '[data-content="ai-message"]',
            '[data-testid="bot-response"]',
            '[role="article"]',
            '[class*="assistantMessage"]',
            '[class*="bot-response"]',
            '[class*="markdown"]',
            '[class*="Markdown"]',
          ];
          for (const sel of selectors) {
            const els = document.querySelectorAll(sel);
            if (els.length > ${beforeSnap.count}) {
              // New element appeared -- get the last one
              const last = els[els.length - 1];
              return (last.innerText || last.textContent || '').trim();
            }
            if (els.length > 0) {
              const last = els[els.length - 1];
              const t = (last.innerText || last.textContent || '').trim();
              // Only return if different from what was there before
              if (t && t !== ${JSON.stringify(beforeSnap.lastText || "")}) return t;
            }
          }
          // Fallback: look in main
          const main = document.querySelector('[role="main"], main');
          if (main) {
            const turns = main.querySelectorAll('[class*="turn"], [class*="message"], [class*="response"]');
            for (let i = turns.length - 1; i >= 0; i--) {
              const t = (turns[i].innerText || '').trim();
              if (t && t.length > 10 && t !== ${JSON.stringify(beforeSnap.lastText || "")}) return t;
            }
          }
          return '';
        })()
      `)) || "";
    } catch {
      /* page busy */
    }

    // Copilot error
    if (
      text.includes("Something went wrong") ||
      text.includes("Let's try again")
    ) {
      throw new Error("Copilot error: " + text.slice(0, 100));
    }

    if (text && text === lastText) {
      stableCount++;
      const generating = await cdp
        .evaluate(
          `
        !!(document.querySelector('button[aria-label*="Stop"]') ||
           document.querySelector('[class*="typing"]') ||
           document.querySelector('[class*="generating"]') ||
           document.querySelector('[class*="loading"]'))
      `,
        )
        .catch(() => false);

      if (!generating && stableCount >= 3) return text;
    } else {
      stableCount = 0;
      if (text && text.length > lastText.length) {
        process.stdout.write(text.slice(lastText.length));
      }
    }

    lastText = text || lastText;
    await sleep(1000);
  }

  if (lastText) return lastText;
  throw new Error("Timed out waiting for response (90s).");
}
