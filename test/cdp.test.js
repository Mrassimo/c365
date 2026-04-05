import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CDPSession } from "../src/cdp.js";

// Minimal mock WebSocket
class MockWebSocket {
  constructor() {
    this.sent = [];
    this.listeners = new Map();
  }
  addEventListener(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
  }
  send(data) {
    this.sent.push(JSON.parse(data));
  }
  // Simulate receiving a message from the "browser"
  receive(msg) {
    const fns = this.listeners.get("message") || [];
    fns.forEach((fn) => fn({ data: JSON.stringify(msg) }));
  }
}

describe("CDPSession", () => {
  it("sends JSON-RPC messages with incrementing IDs", () => {
    const ws = new MockWebSocket();
    const cdp = new CDPSession(ws);

    cdp.send("Page.enable");
    cdp.send("Runtime.evaluate", { expression: "1+1" });

    assert.equal(ws.sent.length, 2);
    assert.equal(ws.sent[0].id, 1);
    assert.equal(ws.sent[0].method, "Page.enable");
    assert.equal(ws.sent[1].id, 2);
    assert.equal(ws.sent[1].method, "Runtime.evaluate");
    assert.equal(ws.sent[1].params.expression, "1+1");
  });

  it("resolves send() promise on matching response", async () => {
    const ws = new MockWebSocket();
    const cdp = new CDPSession(ws);

    const promise = cdp.send("Page.enable");
    ws.receive({ id: 1, result: { ok: true } });

    const result = await promise;
    assert.deepEqual(result, { ok: true });
  });

  it("rejects send() promise on error response", async () => {
    const ws = new MockWebSocket();
    const cdp = new CDPSession(ws);

    const promise = cdp.send("Bad.method");
    ws.receive({ id: 1, error: { message: "Method not found" } });

    await assert.rejects(promise, /Method not found/);
  });

  it("dispatches CDP events to listeners", async () => {
    const ws = new MockWebSocket();
    const cdp = new CDPSession(ws);

    const events = [];
    cdp.on("Page.loadEventFired", (params) => events.push(params));

    ws.receive({ method: "Page.loadEventFired", params: { timestamp: 123 } });

    assert.equal(events.length, 1);
    assert.equal(events[0].timestamp, 123);
  });

  it("supports multiple listeners for same event", () => {
    const ws = new MockWebSocket();
    const cdp = new CDPSession(ws);

    let count = 0;
    cdp.on("Page.loadEventFired", () => count++);
    cdp.on("Page.loadEventFired", () => count++);

    ws.receive({ method: "Page.loadEventFired", params: {} });
    assert.equal(count, 2);
  });

  it("evaluate() returns value from Runtime.evaluate", async () => {
    const ws = new MockWebSocket();
    const cdp = new CDPSession(ws);

    const promise = cdp.evaluate("1+1");
    // The evaluate call sends Runtime.evaluate
    assert.equal(ws.sent[0].method, "Runtime.evaluate");
    assert.equal(ws.sent[0].params.expression, "1+1");
    assert.equal(ws.sent[0].params.returnByValue, true);

    ws.receive({ id: 1, result: { result: { value: 2 } } });
    const val = await promise;
    assert.equal(val, 2);
  });

  it("evaluate() throws on exception", async () => {
    const ws = new MockWebSocket();
    const cdp = new CDPSession(ws);

    const promise = cdp.evaluate("throw new Error('boom')");
    ws.receive({
      id: 1,
      result: {
        exceptionDetails: { text: "Uncaught Error: boom" },
      },
    });

    await assert.rejects(promise, /boom/);
  });

  it("handles out-of-order responses", async () => {
    const ws = new MockWebSocket();
    const cdp = new CDPSession(ws);

    const p1 = cdp.send("First");
    const p2 = cdp.send("Second");

    // Respond to second first
    ws.receive({ id: 2, result: { which: "second" } });
    ws.receive({ id: 1, result: { which: "first" } });

    assert.deepEqual(await p1, { which: "first" });
    assert.deepEqual(await p2, { which: "second" });
  });
});
