export class RpcCorrelator {
    sequence = 0;
    pending = new Map();
    send;
    timeoutMs;
    constructor(send, timeoutMs) {
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
            throw new Error("RpcCorrelator: timeoutMs is required");
        this.send = send;
        this.timeoutMs = timeoutMs;
    }
    onRecord(record) {
        if (record?.type !== "response" || typeof record.id !== "string")
            return false;
        const pending = this.pending.get(record.id);
        if (!pending)
            return false;
        this.pending.delete(record.id);
        clearTimeout(pending.timer);
        if (record.success === false)
            pending.reject(new RpcCommandError(typeof record.error === "string" ? record.error : "unspecified error"));
        else
            pending.resolve(record);
        return true;
    }
    command(type, extra = {}) {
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
    constructor(message) {
        super(message);
        this.name = "RpcCommandError";
    }
}
export function promptDisposition(response) {
    return response?.data?.disposition;
}
