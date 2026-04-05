/**
 * Minimal Chrome DevTools Protocol client using Node's built-in WebSocket.
 */
export class CDPSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.callbacks = new Map();
    this.listeners = new Map();

    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== undefined) {
        const cb = this.callbacks.get(msg.id);
        if (cb) {
          this.callbacks.delete(msg.id);
          if (msg.error) cb.reject(new Error(msg.error.message));
          else cb.resolve(msg.result);
        }
      } else if (msg.method) {
        const fns = this.listeners.get(msg.method);
        if (fns) fns.forEach((fn) => fn(msg.params));
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.callbacks.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
  }

  async evaluate(expression, awaitPromise = false) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || "JS evaluation error");
    }
    return result.result?.value;
  }
}
