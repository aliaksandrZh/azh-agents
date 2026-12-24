import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const BEAT_SLOT = "heartbeat.json";
export function openSpool(spoolDir, options = {}) {
    const onTerminalDelivered = options.onTerminalDelivered ?? (() => { });
    let sequence = 0;
    let serving = null;
    function listPending() {
        if (!existsSync(spoolDir))
            return [];
        return readdirSync(spoolDir)
            .filter((name) => name.endsWith(".json") && name !== BEAT_SLOT)
            .sort()
            .map((name) => join(spoolDir, name));
    }
    function load(path) {
        try {
            return { path, ...JSON.parse(readFileSync(path, "utf8")) };
        }
        catch {
            renameSync(path, `${path}.corrupt`);
            return null;
        }
    }
    function terminalRoute(route) {
        return route === "completed" || route === "failed" || route === "cancelled";
    }
    return {
        append(entry) {
            if (sequence === 0)
                sequence = listPending().length;
            sequence += 1;
            const name = `${String(sequence).padStart(6, "0")}-${entry.id}.json`;
            writeFileSync(join(spoolDir, name), JSON.stringify({ id: entry.id, route: entry.route, body: entry.body }));
        },
        coalescingHeartbeats(heartbeatId) {
            const slot = join(spoolDir, BEAT_SLOT);
            return ({ occurredAt }) => {
                writeFileSync(slot, JSON.stringify({
                    id: heartbeatId,
                    route: "heartbeat",
                    body: { eventId: heartbeatId, occurredAt },
                }));
            };
        },
        async next() {
            if (serving)
                return serving;
            const beat = join(spoolDir, BEAT_SLOT);
            if (existsSync(beat)) {
                const entry = load(beat);
                if (entry) {
                    serving = entry;
                    return serving;
                }
            }
            const pending = listPending().map(load).filter(Boolean);
            if (pending.length === 0)
                return null;
            serving = pending[0];
            return serving;
        },
        remove(entry) {
            if (entry.path)
                rmSync(entry.path, { force: true });
            if (terminalRoute(entry.route))
                onTerminalDelivered();
            if (serving === entry)
                serving = null;
        },
        reject(entry, _reason) {
            if (entry.path)
                renameSync(entry.path, `${entry.path}.rejected`);
            if (serving === entry)
                serving = null;
        },
        count() {
            return listPending().length + (existsSync(join(spoolDir, BEAT_SLOT)) ? 1 : 0);
        },
    };
}
export const terminalRoutes = ["completed", "failed", "cancelled"];
