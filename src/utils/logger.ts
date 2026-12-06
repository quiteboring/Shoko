const PREFIX = "[shoko]";
const COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

const log = (color: string, message: string): void => {
  console.log(COLOR ? `${color}${PREFIX} ${message}\x1b[0m` : `${PREFIX} ${message}`);
};

export const info = (message: string): void => {
  log("\x1b[36m", message);
};

export const success = (message: string): void => {
  log("\x1b[32m", message);
};

export const warn = (message: string): void => {
  log("\x1b[33m", message);
};

export const error = (input: string | Error): void => {
  log("\x1b[31m", input instanceof Error ? (input.stack ?? input.message) : input);
};
