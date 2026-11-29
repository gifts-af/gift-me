import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "@playwright/test";

// A few app-wide switches are flipped by one test while tests in other workers need them left as
// they are. connect_enabled: card-payments.spec.ts runs on three browsers at once, and its
// @layout test on the Android phone and desktop runs while the iPhone's "switched off" test
// turns it off. concierge_open: open-concierge.spec.ts opens it on three browsers at once, which
// changes what every fresh account sees, so specs that need it closed keep it closed
// (keepConciergeClosed); the gallery opens it for its Add a card shots.
// So each test that needs a switch left alone holds a pass,
// and flipping it waits until no other pass is held (a readers-writer lock in files, shared by
// every worker on this machine). global-setup.ts clears them at the start of a run, so a killed
// run can't leave one held.
const ROOT = path.join(tmpdir(), "gifts-af-e2e-switches");
const WAIT_MS = 240_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function switchLock(name: string) {
  const dir = path.join(ROOT, name);
  const flipped = path.join(dir, "flipped");
  const passes = path.join(dir, "passes");

  /** Holds "needs it as it is" until the returned release is called. Waits while it's flipped. */
  async function hold(): Promise<() => void> {
    mkdirSync(passes, { recursive: true });
    const pass = path.join(passes, randomUUID());
    const until = Date.now() + WAIT_MS;
    for (;;) {
      // Take the pass first, then look: a flip that started meanwhile waits for it.
      writeFileSync(pass, "");
      if (!existsSync(flipped)) return () => rmSync(pass, { force: true });
      rmSync(pass, { force: true });
      if (Date.now() > until) throw new Error(`${name} stayed flipped for 4 minutes`);
      await sleep(200);
    }
  }

  /** Runs `fn` with the switch flipped (`flip(true)`, then `flip(false)`), once no other test holds a pass; the caller holds none. */
  async function whileFlipped(flip: (flipped: boolean) => Promise<void>, fn: () => Promise<void>): Promise<void> {
    mkdirSync(passes, { recursive: true });
    // One flipper at a time (other browsers run the same test): a directory made only if absent.
    const flipper = path.join(dir, "flipper");
    for (const until = Date.now() + WAIT_MS; ; ) {
      try {
        mkdirSync(flipper);
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        if (Date.now() > until) throw new Error(`Another test kept ${name} flipped for 4 minutes`);
        await sleep(200);
      }
    }
    writeFileSync(flipped, "");
    try {
      const until = Date.now() + WAIT_MS;
      while (readdirSync(passes).length > 0) {
        if (Date.now() > until) throw new Error(`Other tests kept ${name} needed as it is for 4 minutes`);
        await sleep(200);
      }
      await flip(true);
      try {
        await fn();
      } finally {
        await flip(false);
      }
    } finally {
      rmSync(flipped, { force: true });
      rmSync(flipper, { recursive: true, force: true });
    }
  }

  return { hold, whileFlipped };
}

const connect = switchLock("connect_enabled");
const conciergeOpen = switchLock("concierge_open");

export function clearSwitches(): void {
  rmSync(ROOT, { recursive: true, force: true });
}

/** Holds "needs paying by card on" until the returned release is called. Waits while it's being switched off. */
export const holdConnectOn = connect.hold;

/** Runs `fn` with paying by card switched off, once no other test holds a pass; the caller holds none. */
export function whileConnectOff(setOn: (on: boolean) => Promise<void>, fn: () => Promise<void>): Promise<void> {
  return connect.whileFlipped((off) => setOn(!off), fn);
}

/** Holds "needs the concierge closed" (concierge_open 0, a fresh database's value) until released. */
export const holdConciergeClosed = conciergeOpen.hold;

/**
 * For a spec file whose tests need the concierge closed (what a fresh account sees changes while
 * it's open): each test holds it closed, waiting first while open-concierge.spec.ts has it open.
 */
export function keepConciergeClosed(): void {
  let release: (() => void) | null = null;
  test.beforeEach(async ({}, info) => {
    // The wait for an open-concierge test to finish counts against the test's time.
    info.setTimeout(info.timeout + WAIT_MS);
    release = await holdConciergeClosed();
  });
  test.afterEach(() => {
    release?.();
    release = null;
  });
}

/** Runs `fn` with the concierge open to everyone (concierge_open 1), once no other test needs it closed. */
export function whileConciergeOpen(setOpen: (open: boolean) => Promise<void>, fn: () => Promise<void>): Promise<void> {
  return conciergeOpen.whileFlipped(setOpen, fn);
}
