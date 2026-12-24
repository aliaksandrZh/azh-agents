import { read, validate } from "@aliaksandrzh/azh-ts-toolkit/validation";

export class EnvError extends Error {
  constructor(message: string) {
    super(`required env: ${message}`);
    this.name = "EnvError";
  }
}

type Env = NodeJS.ProcessEnv;

export function requiredEnv(env: Env, name: string): string {
  try {
    return read(env, name).required().nonEmpty().asString();
  } catch (error) {
    throw new EnvError(String((error as Error).message));
  }
}

export function requiredInt(env: Env, name: string): number {
  try {
    return read(env, name).required().asNumber().positive();
  } catch (error) {
    throw new EnvError(`${name} must be a positive number (got: ${String(env[name])})`);
  }
}

export function requiredIntList(env: Env, name: string): number[] {
  try {
    const raw = requiredEnv(env, name);
    return raw.split(",").map((part) => validate(part, name).asNumber().positive());
  } catch (error) {
    throw new EnvError(`${name} must be a comma-separated list of positive numbers (got: ${String(env[name])})`);
  }
}

export function clampSeconds(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
