export declare function openLogs(logsDir: string, maxLogBytes: number, bootLine: string): Logs;
export interface Logs {
    write(fileName: string, text: string): void;
}
export declare class LogTrio implements Logs {
    private readonly logsDir;
    private readonly maxLogBytes;
    constructor(logsDir: string, maxLogBytes: number);
    usedBytes(): number;
    write(fileName: string, text: string): void;
    private rotate;
    private enforceBudget;
    private dropOldestSegment;
}
