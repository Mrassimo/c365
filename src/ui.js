const esc = (code) => `\x1b[${code}m`;
const reset = esc(0);
export const dim = (s) => esc(2) + s + reset;
export const bold = (s) => esc(1) + s + reset;
export const green = (s) => esc(32) + s + reset;
export const red = (s) => esc(31) + s + reset;
export const yellow = (s) => esc(33) + s + reset;
export const cyan = (s) => esc(36) + s + reset;
export const gray = (s) => esc(90) + s + reset;

export function spinner(label) {
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let i = 0;
  const id = setInterval(() => {
    process.stderr.write(
      `\r${gray(frames[i++ % frames.length])} ${dim(label)}`,
    );
  }, 80);
  return {
    stop: () => {
      clearInterval(id);
      process.stderr.write("\r\x1b[K");
    },
  };
}
