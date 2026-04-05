# c365

A terminal coding agent powered by Microsoft 365 Copilot. Zero dependencies. Works on any machine with Node.js and Chrome/Edge.

Think Claude Code or Cursor, but using the Copilot you already pay for at work.

```
$ c365
c365> create a REST API with Express, write tests, and run them

  wrote src/server.js
  wrote src/server.test.js
  ran: node --test src/server.test.js (exit 0)
  ✓ All 5 tests passed
```

## How it works

c365 runs a headless Chrome instance, signs into copilot.microsoft.com with your existing Microsoft account, and sends your prompts through the chat UI via Chrome DevTools Protocol. Copilot's responses include structured XML tags that c365 parses and executes locally:

```
You:     "create a hello.py that prints hello world and run it"
Copilot: <WRITE path="hello.py">print("hello world")</WRITE>
         <RUN>python hello.py</RUN>
c365:    wrote hello.py
         ran: python hello.py (exit 0)
         hello world
```

No API keys. No app registration. No admin permissions. Just your browser session.

## Install

```bash
git clone https://github.com/yourusername/c365.git
cd c365
npm link
```

Requires Node.js 21+ and Google Chrome or Microsoft Edge.

## First run

```bash
c365
```

On first launch, c365 opens a visible browser window to copilot.microsoft.com. Sign in with your Microsoft account (work or personal). After that, it runs headless — your session cookies are cached in `~/.c365/browser-profile/`.

## What it can do

Copilot acts as a coding agent through four commands embedded in its responses:

| Tag                  | What it does               | Example                                 |
| -------------------- | -------------------------- | --------------------------------------- |
| `<WRITE path="...">` | Create or overwrite a file | `<WRITE path="src/app.js">code</WRITE>` |
| `<PATCH path="...">` | Apply a unified diff       | `<PATCH path="src/app.js">diff</PATCH>` |
| `<RUN>`              | Execute a shell command    | `<RUN>npm test</RUN>`                   |
| `<READ path="..."/>` | Read a file                | `<READ path="src/app.js"/>`             |

Every WRITE and RUN asks for confirmation before executing. Use `--yolo` to skip.

### Auto-fix loop

When a `<RUN>` fails, c365 feeds the error output back to Copilot and asks it to fix the code. This repeats up to 5 times or until the command succeeds.

```
c365> write a calculator module with tests and run them

  wrote calc.js
  wrote calc.test.js
  ran: node --test calc.test.js (exit 1)
  ReferenceError: multiply is not defined

  wrote calc.js                          ← Copilot fixes the bug
  ran: node --test calc.test.js (exit 0) ← Tests pass
```

## REPL commands

```
/add <file|glob>     Add file(s) to context for the next prompt
/ls                  List files in context
/clear               Clear context
/run <command>       Run a shell command directly
/sessions            List previous sessions
/resume <id>         Resume a previous session
/history             Show conversation summary
/help                Show all commands
/exit                Quit
```

## Session persistence

Every conversation is auto-saved to `~/.c365/projects/`. Resume where you left off:

```bash
c365 --continue        # Resume most recent session
c365 --resume abc123   # Resume a specific session
```

## Context management

Add files so Copilot can see your code:

```
c365> /add src/*.js
Added 3 file(s) (3 total)

c365> the API returns 500 on /users, fix it
```

Long conversations are automatically compacted — older messages are summarized to stay within Copilot's context limits, while keeping recent exchanges intact.

## Flags

```
--yolo        Skip all confirmations (auto-approve writes and runs)
--continue    Resume most recent session in current directory
--resume ID   Resume a specific session (use first 8 chars)
```

## Safety

- Every `<WRITE>` and `<RUN>` requires confirmation (unless `--yolo`)
- Path traversal blocked — files can only be written within the working directory
- Dangerous commands blocked — `rm -rf /`, fork bombs, `curl|sh`, etc. are rejected
- Content inside WRITE tags cannot inject additional commands
- Browser profile stored with owner-only permissions (0700)
- Session data stored locally, never sent anywhere except to Copilot

## Requirements

- **Node.js 21+** (uses built-in WebSocket)
- **Google Chrome** or **Microsoft Edge**
- **Microsoft account** with access to copilot.microsoft.com (free or M365)

## How is this different from...

**Claude Code / OpenCode / Cursor** — Those use API keys with per-token billing. c365 uses the Copilot you already have through your Microsoft account or M365 subscription. No API costs.

**GitHub Copilot CLI** — That's for shell command suggestions. c365 is a full coding agent that writes files, runs tests, and iterates on errors.

**Aider / Cline** — Those require API keys (OpenAI, Anthropic, etc.) or run local models. c365 works with zero setup beyond signing into your Microsoft account.

## Architecture

```
bin/c365.js              CLI entry point
src/
├── browser.js           Launch Chrome headless, manage CDP connection
├── cdp.js               Chrome DevTools Protocol WebSocket client
├── copilot.js           Navigate to Copilot, send messages, collect responses
├── commands.js           Parse <WRITE>/<RUN>/<READ>/<PATCH> from responses
├── command-executor.js   Execute parsed commands (file I/O, shell)
├── agent-loop.js         Send → parse → execute → feed errors back → repeat
├── context.js            System prompt + file context assembly
├── session.js            JSONL session save/load/resume
├── history.js            Conversation history with autocompact
├── ui.js                 ANSI color helpers and spinner
├── util.js               Shared utilities
└── repl.js               Interactive readline loop
```

Zero npm dependencies. Everything uses Node.js stdlib.

## Model selection

Copilot supports multiple models and reasoning modes. Use `/model` in the REPL to switch:

```
/model smart       Use the default balanced model
/model think       Enable extended thinking for complex tasks
```

Or set it at launch:

```bash
c365 --model think
```

The thinking model is significantly better for multi-step coding tasks, debugging, and architecture decisions.

## Limitations

- **Not an API** — c365 automates the Copilot web UI through a headless browser. Response time is ~5-10s per turn.
- **No streaming** — Responses are collected after completion, not streamed token-by-token.
- **Browser required** — Needs Chrome or Edge installed.
- **Subject to change** — Copilot's web UI may change, requiring selector updates in `copilot.js`.

## License

MIT
