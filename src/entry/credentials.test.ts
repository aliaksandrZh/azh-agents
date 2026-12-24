import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { exportCredentialPointers } from "./credentials.ts";

function profileWith(credentialsJson: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), "entry-creds-"));
  if (credentialsJson !== null) writeFileSync(join(dir, "credentials.json"), credentialsJson);
  return dir;
}

describe("exportCredentialPointers", () => {
  it("exports each binding as env → target pointer", () => {
    const dir = profileWith(JSON.stringify({
      bindings: [
        { name: "github-write-pat", env: "GIT_CLONE_TOKEN_FILE", target: "/run/secrets/pat.txt" },
        { name: "registry-auth", env: "AUTH_FILE", target: "/run/secrets/auth.json" },
      ],
    }));
    try {
      const env: Record<string, string> = {};
      exportCredentialPointers(dir, env, (line) => { throw new Error(`unexpected warning: ${line}`); });
      expect(env).toEqual({
        GIT_CLONE_TOKEN_FILE: "/run/secrets/pat.txt",
        AUTH_FILE: "/run/secrets/auth.json",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an absent credentials.json exports nothing and is not an error", () => {
    const dir = mkdtempSync(join(tmpdir(), "entry-creds-"));
    try {
      const env: Record<string, string> = { PREEXISTING: "kept" };
      exportCredentialPointers(dir, env, () => { throw new Error("unexpected warning"); });
      expect(env).toEqual({ PREEXISTING: "kept" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("malformed bindings warn and are skipped, valid ones still export", () => {
    const warnings: string[] = [];
    const dir = profileWith(JSON.stringify({
      bindings: [
        { name: "broken" },
        { name: "good", env: "GOOD_FILE", target: "/run/secrets/good.txt" },
      ],
    }));
    try {
      const env: Record<string, string> = {};
      exportCredentialPointers(dir, env, (line) => warnings.push(line));
      expect(env).toEqual({ GOOD_FILE: "/run/secrets/good.txt" });
      expect(warnings.join()).toMatch(/bindings\[0\] is malformed/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unreadable credentials.json warns and exports nothing", () => {
    const warnings: string[] = [];
    const dir = profileWith("not json");
    try {
      const env: Record<string, string> = {};
      exportCredentialPointers(dir, env, (line) => warnings.push(line));
      expect(env).toEqual({});
      expect(warnings.join()).toMatch(/credentials.json is unreadable/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
