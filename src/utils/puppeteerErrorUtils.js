// puppeteerErrorUtils.js

export function isTransientPuppeteerError(err) {
  if (!err || !err.message) return false;

  const knownErrors = [
    "Target closed",
    "Execution context",
    "Cannot find context",
    "Frame was detached",
    "Session closed",
    "No execution context",
    "WebSocket is not open",
  ];

  return knownErrors.some((msg) => err.message.includes(msg));
}
