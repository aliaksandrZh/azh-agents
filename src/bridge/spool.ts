import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Spool, SpoolEntry } from "./ports.ts";

const BEAT_SLOT = "heartbeat.json";

export function openSpool(spoolDir: string, options: { onTerminalDelivered?: () => void } = {}): Spool {
  const onTerminalDelivered = options.onTerminalDelivered ?? (() => {});
  let sequence = 0;
  let serving: SpoolEntry | null = null;

  function listPending(): string[] {
    if (!existsSync(spoolDir)) return [];
    return readdirSync(spoolDir)
      .filter((name) => name.endsWith(".json") && name !== BEAT_SLOT)
      .sort()
      .map((name) => join(spoolDir, name));
  }

  function load(path: string): SpoolEntry | null {
    try {
      return { path, ...(JSON.parse(readFileSync(path, "utf8")) as { id: string; route: string; body: Record<string, unknown> }) };
    } catch {
      renameSync(path, `${path}.corrupt`);
      return null;
    }
  }

  function terminalRoute(route: string): boolean {
    return route === "completed" || route === "failed" || route === "cancelled";
  }

  return {
    append(entry: { id: string; route: string; body: { [key: string]: unknown } }): void {
      if (sequence === 0) sequence = listPending().length;
      sequence += 1;
      const name = `${String(sequence).padStart(6, "0")}-${entry.id}.json`;
      writeFileSync(join(spoolDir, name), JSON.stringify({ id: entry.id, route: entry.route, body: entry.body }));
    },

    coalescingHeartbeats(heartbeatId: string): (beat: { occurredAt: string }) => void {
      const slot = join(spoolDir, BEAT_SLOT);
      return ({ occurredAt }) => {
        writeFileSync(slot, JSON.stringify({
          id: heartbeatId,
          route: "heartbeat",
          body: { eventId: heartbeatId, occurredAt },
        }));
      };
    },

    async next(): Promise<SpoolEntry | null> {
      if (serving) return serving;
      const beat = join(spoolDir, BEAT_SLOT);
      if (existsSync(beat)) {
        const entry = load(beat);
        if (entry) {
          serving = entry;
          return serving;
        }
      }
      const pending = listPending().map(load).filter(Boolean) as SpoolEntry[];
      if (pending.length === 0) return null;
      serving = pending[0]!;
      return serving;
    },

    remove(entry: SpoolEntry): void {
      if (entry.path) rmSync(entry.path, { force: true });
      if (terminalRoute(entry.route)) onTerminalDelivered();
      if (serving === entry) serving = null;
    },

    reject(entry: SpoolEntry, _reason: string): void {
      if (entry.path) renameSync(entry.path, `${entry.path}.rejected`);
      if (serving === entry) serving = null;
    },

    count(): number {
      return listPending().length + (existsSync(join(spoolDir, BEAT_SLOT)) ? 1 : 0);
    },
  };
}

export const terminalRoutes = ["completed", "failed", "cancelled"] as const;
