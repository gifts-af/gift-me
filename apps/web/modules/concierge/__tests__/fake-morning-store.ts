import type { StepKey } from "@gifts-af/core";
import type { HeldStep } from "../rounds/morning";
import type { HeldSend, MorningStore } from "../rounds/morning-store";
import type { FakeRoundStore } from "./fake-round-store";

type Row = { roundId: string; userId: string; step: StepKey; heldAt: string | null; heldBatch: string | null };

/**
 * In-memory MorningStore over a FakeRoundStore's sends, so a held row is that round's key. The
 * claim's single-statement race is tested against the database (morning-db.test.ts).
 */
export class FakeMorningStore implements MorningStore {
  rows = new Map<string, Row>();
  released: string[] = [];
  /** Each hold gets a later time, a second apart. */
  private clock = Date.parse("2027-01-01T07:00:00.000Z");

  constructor(private readonly rounds: FakeRoundStore) {}

  private key = (roundId: string, step: StepKey) => `${roundId}|${step}`;

  async hold(roundId: string, step: HeldStep) {
    if (!this.rounds.sends.get(roundId)?.has(step)) return null;
    const k = this.key(roundId, step);
    const row = this.rows.get(k);
    if (row && (row.heldAt !== null || row.heldBatch !== null)) return null;
    this.clock += 1000;
    const heldAt = new Date(this.clock).toISOString();
    this.rows.set(k, { roundId, userId: this.rounds.round(roundId).userId, step, heldAt, heldBatch: null });
    return heldAt;
  }

  async unhold(roundId: string, step: HeldStep, heldAt: string) {
    const row = this.rows.get(this.key(roundId, step));
    if (!row || row.heldAt !== heldAt || row.heldBatch !== null) return false;
    row.heldAt = null;
    return true;
  }

  async claim(userId: string, batchId: string): Promise<HeldSend[]> {
    const out: HeldSend[] = [];
    for (const row of this.rows.values()) {
      if (row.userId !== userId || row.heldAt === null || row.heldBatch !== null) continue;
      row.heldBatch = batchId;
      out.push({ roundId: row.roundId, userId: row.userId, step: row.step, heldAt: row.heldAt });
    }
    return out.sort((a, b) => Date.parse(a.heldAt) - Date.parse(b.heldAt));
  }

  async unclaim(batchId: string) {
    for (const row of this.rows.values()) if (row.heldBatch === batchId && row.heldAt !== null) row.heldBatch = null;
  }

  async finish(batchId: string, keys: { roundId: string; step: StepKey }[]) {
    for (const k of keys) {
      const row = this.rows.get(this.key(k.roundId, k.step));
      if (row?.heldBatch === batchId) row.heldAt = null;
    }
  }

  async release(roundId: string, step: StepKey, batchId: string) {
    const k = this.key(roundId, step);
    const row = this.rows.get(k);
    if (row?.heldBatch !== batchId) return false;
    this.rows.delete(k);
    this.rounds.sends.get(roundId)?.delete(step);
    this.rounds.round(roundId).nextActionAt = new Date(0);
    this.released.push(`${roundId}:${step}`);
    return true;
  }

  async heldLongerThan() {
    return [...this.rows.values()].filter((r) => r.heldAt !== null).length;
  }

  /** Records the step's key and holds it, as a round job would. */
  async seed(roundId: string, step: HeldStep): Promise<string> {
    const sends = this.rounds.sends.get(roundId) ?? new Set<StepKey>();
    sends.add(step);
    this.rounds.sends.set(roundId, sends);
    const heldAt = await this.hold(roundId, step);
    if (!heldAt) throw new Error(`Couldn't hold ${roundId}:${step}`);
    return heldAt;
  }

  /** The rows still held, as "round:step". */
  held(): string[] {
    return [...this.rows.values()].filter((r) => r.heldAt !== null).map((r) => `${r.roundId}:${r.step}`);
  }
}
