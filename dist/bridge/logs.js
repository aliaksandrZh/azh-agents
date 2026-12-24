import { appendFileSync, existsSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
const TRIO = ["stdout.log", "stderr.log", "bridge.log"];
export function openLogs(logsDir, maxLogBytes, bootLine) {
    const logs = new LogTrio(logsDir, maxLogBytes);
    logs.write("bridge.log", bootLine);
    return logs;
}
export class LogTrio {
    logsDir;
    maxLogBytes;
    constructor(logsDir, maxLogBytes) {
        this.logsDir = logsDir;
        this.maxLogBytes = maxLogBytes;
    }
    usedBytes() {
        if (!existsSync(this.logsDir))
            return 0;
        return readdirSync(this.logsDir)
            .filter((name) => name.endsWith(".log") || name.endsWith(".log.1"))
            .reduce((total, name) => total + statSync(join(this.logsDir, name)).size, 0);
    }
    write(fileName, text) {
        if (!TRIO.includes(fileName))
            throw new Error(`not part of the log trio: ${fileName}`);
        const share = Math.floor(this.maxLogBytes / 2);
        const file = join(this.logsDir, fileName);
        const size = existsSync(file) ? statSync(file).size : 0;
        const bytes = Buffer.byteLength(text);
        if (size + bytes > share || this.usedBytes() + bytes > this.maxLogBytes)
            this.rotate(fileName);
        appendFileSync(file, text);
        this.enforceBudget();
    }
    rotate(fileName) {
        const segment = join(this.logsDir, `${fileName}.1`);
        if (existsSync(segment))
            rmSync(segment);
        const current = join(this.logsDir, fileName);
        if (existsSync(current))
            renameSync(current, segment);
        appendFileSync(current, `[rotated ${new Date().toISOString()}] log budget reached\n`);
    }
    enforceBudget() {
        let overshoot = this.usedBytes() - this.maxLogBytes;
        while (overshoot > 0 && this.dropOldestSegment())
            overshoot = this.usedBytes() - this.maxLogBytes;
    }
    dropOldestSegment() {
        const segments = existsSync(this.logsDir)
            ? readdirSync(this.logsDir).filter((name) => name.endsWith(".log.1")).sort()
            : [];
        if (segments.length === 0)
            return false;
        rmSync(join(this.logsDir, segments[0]));
        return true;
    }
}
