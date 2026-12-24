import { appendFileSync, existsSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const TRIO = ["stdout.log", "stderr.log", "bridge.log"];

export function openLogs(logsDir: string, maxLogBytes: number, bootLine: string): Logs {
  const logs = new LogTrio(logsDir, maxLogBytes);
  logs.write("bridge.log", bootLine);
  return logs;
}

export interface Logs {
  write(fileName: string, text: string): void;
}

export class LogTrio implements Logs {
  private readonly logsDir: string;
  private readonly maxLogBytes: number;

  constructor(logsDir: string, maxLogBytes: number) {
    this.logsDir = logsDir;
    this.maxLogBytes = maxLogBytes;
  }

  usedBytes(): number {
    if (!existsSync(this.logsDir)) return 0;
    return readdirSync(this.logsDir)
      .filter((name) => name.endsWith(".log") || name.endsWith(".log.1"))
      .reduce((total, name) => total + statSync(join(this.logsDir, name)).size, 0);
  }

  write(fileName: string, text: string): void {
    if (!TRIO.includes(fileName)) throw new Error(`not part of the log trio: ${fileName}`);
    const share = Math.floor(this.maxLogBytes / 2);
    const file = join(this.logsDir, fileName);
    const size = existsSync(file) ? statSync(file).size : 0;
    const bytes = Buffer.byteLength(text);
    if (size + bytes > share || this.usedBytes() + bytes > this.maxLogBytes)
      this.rotate(fileName);
    appendFileSync(file, text);
    this.enforceBudget();
  }

  private rotate(fileName: string): void {
    const segment = join(this.logsDir, `${fileName}.1`);
    if (existsSync(segment)) rmSync(segment);
    const current = join(this.logsDir, fileName);
    if (existsSync(current)) renameSync(current, segment);
    appendFileSync(current, `[rotated ${new Date().toISOString()}] log budget reached\n`);
  }

  private enforceBudget(): void {
    let overshoot = this.usedBytes() - this.maxLogBytes;
    while (overshoot > 0 && this.dropOldestSegment())
      overshoot = this.usedBytes() - this.maxLogBytes;
  }

  private dropOldestSegment(): boolean {
    const segments = existsSync(this.logsDir)
      ? readdirSync(this.logsDir).filter((name) => name.endsWith(".log.1")).sort()
      : [];
    if (segments.length === 0) return false;
    rmSync(join(this.logsDir, segments[0]!));
    return true;
  }
}
