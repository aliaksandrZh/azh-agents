import { spawn } from "node:child_process";
function readLines(stream, onLine) {
    stream.setEncoding("utf8");
    let buffer = "";
    stream.on("data", (chunk) => {
        buffer += chunk;
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (line.length === 0)
                continue;
            onLine(line);
        }
    });
}
function adapt(child) {
    const exit = new Promise((resolve) => {
        child.on("exit", (code) => resolve(code ?? -1));
    });
    return {
        pid: child.pid,
        writeStdin(line) {
            child.stdin?.write(line);
        },
        endStdin() {
            child.stdin?.end();
        },
        kill(signal) {
            child.kill(signal);
        },
        onStdoutLine(callback) {
            if (child.stdout)
                readLines(child.stdout, callback);
        },
        onStderr(callback) {
            child.stderr?.setEncoding("utf8");
            child.stderr?.on("data", callback);
        },
        onError(callback) {
            child.on("error", callback);
        },
        exit,
    };
}
export function createAgentSpawner(bin, options) {
    return {
        spawn(args) {
            const child = spawn(bin, args, {
                cwd: options.cwd,
                env: options.env,
                stdio: ["pipe", "pipe", "pipe"],
            });
            return adapt(child);
        },
    };
}
