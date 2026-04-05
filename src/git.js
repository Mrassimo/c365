import { execSync } from "child_process";

function run(cmd) {
  try {
    const output = execSync(cmd, {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    });
    return { exitCode: 0, output };
  } catch (err) {
    return {
      exitCode: err.status || 1,
      output: (err.stdout || "") + (err.stderr || ""),
    };
  }
}

export function gitStatus() {
  return run("git status --short --branch");
}

export function gitDiff(path) {
  const cmd = path ? `git diff -- "${path}"` : "git diff";
  return run(cmd);
}

export function gitCommit(message) {
  // Stage all changes, then commit
  const add = run("git add -A");
  if (add.exitCode !== 0) return add;
  return run(`git commit -m "${message.replace(/"/g, '\\"')}"`);
}
