import { read, validate } from "@aliaksandrzh/azh-ts-toolkit/validation";
export class EnvError extends Error {
    constructor(message) {
        super(`required env: ${message}`);
        this.name = "EnvError";
    }
}
export function requiredEnv(env, name) {
    try {
        return read(env, name).required().nonEmpty().asString();
    }
    catch (error) {
        throw new EnvError(String(error.message));
    }
}
export function requiredInt(env, name) {
    try {
        return read(env, name).required().asNumber().positive();
    }
    catch (error) {
        throw new EnvError(`${name} must be a positive number (got: ${String(env[name])})`);
    }
}
export function requiredIntList(env, name) {
    try {
        const raw = requiredEnv(env, name);
        return raw.split(",").map((part) => validate(part, name).asNumber().positive());
    }
    catch (error) {
        throw new EnvError(`${name} must be a comma-separated list of positive numbers (got: ${String(env[name])})`);
    }
}
export function clampSeconds(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
