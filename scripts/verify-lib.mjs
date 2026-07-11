// Shared bits for the verification scripts.

import { chromium } from 'playwright-core';
import fs from 'node:fs';

export function launchBrowser() {
  // The pre-installed Chromium may not match playwright-core's pinned
  // revision, so point at it explicitly.
  const preinstalled = '/opt/pw-browsers/chromium';
  return chromium.launch({
    executablePath: fs.existsSync(preinstalled) ? preinstalled : undefined,
  });
}

let failures = 0;
export function check(cond, label) {
  if (cond) {
    console.log(`  ok  ${label}`);
  } else {
    failures += 1;
    console.error(`FAIL  ${label}`);
  }
}

export function finish(name) {
  if (failures) {
    console.error(`\n${name}: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log(`\n${name}: all checks passed.`);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn, { timeout = 10000, interval = 200 } = {}) {
  const t0 = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch { /* retry */ }
    if (Date.now() - t0 > timeout) throw new Error('waitFor timed out');
    await sleep(interval);
  }
}
