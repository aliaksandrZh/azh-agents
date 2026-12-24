interface PendingCommand {
  resolve: (response: RpcResponse) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface RpcResponse {
  type: "response";
  id: string;
  command?: string;
  success?: boolean;
  error?: string;
  data?: { [key: string]: unknown };
  [key: string]: unknown;
}

interface RpcRecord {
  type?: unknown;
  id?: unknown;
  success?: unknown;
  error?: unknown;
  [key: string]: unknown;
}

export class RpcCorrelator {
  private sequence = 0;
  private readonly pending = new Map<string, PendingCommand>();
  private readonly send: (line: string) => void;
  private readonly timeoutMs: number;

  constructor(send: (line: string) => void, timeoutMs: number) {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
      throw new Error("RpcCorrelator: timeoutMs is required");
    this.send = send;
    this.timeoutMs = timeoutMs;
  }

  onRecord(record: RpcRecord | null): boolean {
    if (record?.type !== "response" || typeof record.id !== "string") return false;
    const pending = this.pending.get(record.id);
    if (!pending) return false;
    this.pending.delete(record.id);
    clearTimeout(pending.timer);
    if (record.success === false)
      pending.reject(new RpcCommandError(typeof record.error === "string" ? record.error : "unspecified error"));
    else
      pending.resolve(record as RpcResponse);
    return true;
  }

  command(type: string, extra: Record<string, unknown> = {}): Promise<RpcResponse> {
    if (this.pending.size > 0)
      return Promise.reject(new Error(`rpc command '${type}' refused: a command handshake is already in flight`));
    this.sequence += 1;
    const id = `req-${this.sequence}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`rpc command '${type}' timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send(JSON.stringify({ id, type, ...extra }));
    });
  }
}

export class RpcCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RpcCommandError";
  }
}

export type PromptDisposition = "started" | "queued" | "handled" | undefined;

export function promptDisposition(
  response: { data?: { disposition?: unknown } } | null | undefined,
): PromptDisposition {
  return response?.data?.disposition as PromptDisposition;
}
