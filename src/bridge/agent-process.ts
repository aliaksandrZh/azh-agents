import { spawn } from "node:child_process";
import type { AgentProcess, AgentSpawner } from "./ports.ts";

interface ChildLike {
  pid: number | undefined;
  stdin: { write(chunk: string): void; end(): void } | null;
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  kill(signal: NodeJS.Signals): boolean;
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
}

function readLines(stream: NodeJS.ReadableStream, onLine: (line: string) => void): void {
  stream.setEncoding("utf8");
  let buffer = "";
  stream.on("data", (chunk) => {
    buffer += chunk;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line.length === 0) continue;
      onLine(line);
    }
  });
}

function adapt(child: ChildLike): AgentProcess {
  const exit = new Promise<number>((resolve) => {
    child.on("exit", (code) => resolve(code ?? -1));
  });
  return {
    pid: child.pid,
    writeStdin(line: string): void {
      child.stdin?.write(line);
    },
    endStdin(): void {
      child.stdin?.end();
    },
    kill(signal: NodeJS.Signals): void {
      child.kill(signal);
    },
    onStdoutLine(callback: (line: string) => void): void {
      if (child.stdout) readLines(child.stdout, callback);
    },
    onStderr(callback: (chunk: string) => void): void {
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", callback);
    },
    onError(callback: (error: Error) => void): void {
      child.on("error", callback);
    },
    exit,
  };
}

export function createAgentSpawner(bin: string, options: {
  cwd: string;
  env: NodeJS.ProcessEnv;
}): AgentSpawner {
  return {
    spawn(args: string[]): AgentProcess {
      const child = spawn(bin, args, {
        cwd: options.cwd,
        env: options.env,
        stdio: ["pipe", "pipe", "pipe"],
      }) as unknown as ChildLike;
      return adapt(child);
    },
  };
}
