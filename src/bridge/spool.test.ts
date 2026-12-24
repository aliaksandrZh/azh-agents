import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openSpool } from "./spool.ts";

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("openSpool", () => {
  it("appends durably, delivers in order, removes on completion", async () => {
    const spoolDir = tempDir("spool-");
    const markers: string[] = [];
    const spool = openSpool(spoolDir, { onTerminalDelivered: () => markers.push("t") });
    spool.append({ id: "e1", route: "events", body: { eventId: "e1", type: "tool_started" } });
    spool.append({ id: "e2", route: "events", body: { eventId: "e2", type: "tool_completed" } });
    spool.append({ id: "t1", route: "completed", body: { eventId: "t1" } });

    expect(spool.count()).toBe(3);
    const first = await spool.next();
    expect(first!.id).toBe("e1");
    spool.remove(first!);
    const second = await spool.next();
    expect(second!.id).toBe("e2");
    spool.remove(second!);
    const third = await spool.next();
    expect(third!.id).toBe("t1");
    spool.remove(third!);
    expect(spool.count()).toBe(0);
    expect(markers).toEqual(["t"]);
    rmSync(spoolDir, { recursive: true, force: true });
  });

  it("coalesces heartbeats to the latest beat, delivered once", async () => {
    const spoolDir = tempDir("spool-hb-");
    const spool = openSpool(spoolDir);
    const beats = spool.coalescingHeartbeats("hb-1");
    beats({ occurredAt: "t1" });
    beats({ occurredAt: "t2" });
    expect(spool.count()).toBe(1);
    const beat = await spool.next();
    expect(beat!.id).toBe("hb-1");
    expect((beat!.body as { eventId: string }).eventId).toBe("hb-1");
    const raw = JSON.parse(readFileSync(join(spoolDir, "heartbeat.json"), "utf8"));
    expect(raw.body.occurredAt).toBe("t2");
    spool.remove(beat!);
    expect(spool.count()).toBe(0);
    rmSync(spoolDir, { recursive: true, force: true });
  });

  it("redelivers the same eventIds after a bridge restart", async () => {
    const spoolDir = tempDir("spool-restart-");
    const first = openSpool(spoolDir);
    first.append({ id: "e1", route: "events", body: { eventId: "e1", type: "tool_started" } });
    first.append({ id: "t1", route: "failed", body: { eventId: "t1", error: { code: "c" } } });

    const second = openSpool(spoolDir);
    const redelivered: string[] = [];
    for (let i = 0; i < 2; i++) {
      const entry = await second.next();
      redelivered.push(entry!.id);
      second.remove(entry!);
    }
    expect(redelivered).toEqual(["e1", "t1"]);
    rmSync(spoolDir, { recursive: true, force: true });
  });

  it("treats the cancelled route as terminal (done marker)", async () => {
    const spoolDir = tempDir("spool-cancelled-");
    const markers: number[] = [];
    const spool = openSpool(spoolDir, { onTerminalDelivered: () => markers.push(1) });
    spool.append({ id: "c1", route: "cancelled", body: { eventId: "c1" } });
    const entry = await spool.next();
    spool.remove(entry!);
    expect(markers).toHaveLength(1);
    rmSync(spoolDir, { recursive: true, force: true });
  });

  it("parks permanently rejected entries as .rejected and keeps the spool clear", async () => {
    const spoolDir = tempDir("spool-reject-");
    const spool = openSpool(spoolDir);
    spool.append({ id: "e1", route: "tool", body: { eventId: "e1" } });
    const entry = await spool.next();
    spool.reject(entry!, "permanent 400");
    expect(existsSync(join(spoolDir, entry!.path!.split("/").pop()! + ".rejected"))).toBe(true);
    expect(spool.count()).toBe(0);
    const next = await spool.next();
    expect(next).toBeNull();
    rmSync(spoolDir, { recursive: true, force: true });
  });

  it("names corrupt entries .corrupt and never blocks the queue", async () => {
    const spoolDir = tempDir("spool-corrupt-");
    const spool = openSpool(spoolDir);
    spool.append({ id: "good", route: "events", body: { eventId: "good" } });
    const files = readdirSync(spoolDir);
    writeFileSync(join(spoolDir, files[0]!), "{broken");
    const again = openSpool(spoolDir);
    expect(await again.next()).toBeNull();
    expect(existsSync(join(spoolDir, files[0]! + ".corrupt"))).toBe(true);
    rmSync(spoolDir, { recursive: true, force: true });
  });
});
