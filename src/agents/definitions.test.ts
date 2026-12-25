import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadDefinition, materializeAgentProfile, materializeProfile } from "./definitions.ts";
import { TOOLS_CATALOG } from "../tools/catalog.ts";

const FIXTURES = join(import.meta.dirname, "..", "..", "tests", "fixtures", "definitions");

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "agent-defs-"));
}

function withDefinition(files: Record<string, string>, run: (dir: string) => void): void {
  const dir = tempDir();
  mkdirSync(join(dir, "worker"), { recursive: true });
  writeFileSync(join(dir, "worker", "Dockerfile"), "FROM scratch\n");
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(join(dir, "worker", file), content);
  }
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const validManifest = JSON.stringify({
  name: "worker",
  clone_mode: "branch-continue",
  tools: ["report_progress"],
  forward_progress_events: [],
  resources: { cpu: 2, memory: "2GiB" },
});

const catchError = (run: () => void): Error => {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the call to fail");
};

describe("loadDefinition", () => {
  it("loads the azh-worker fixture with the compiled catalog available for its tools", () => {
    const profile = loadDefinition("azh-worker", FIXTURES);
    expect(profile.name).toBe("azh-worker");
    expect(profile.manifest.clone_mode).toBe("branch-continue");
    expect(profile.manifest.require_spec_approval).toBe(true);
    for (const tool of profile.manifest.tools) {
      expect(profile.toolCatalog.tools[tool]).toBeDefined();
    }
    expect(profile.assetNames).toContain("skills");
    expect(profile.sourceDir).toBe(join(FIXTURES, "azh-worker"));
  });

  it("rejects an unknown agent", () => {
    expect(() => loadDefinition("missing", FIXTURES)).toThrow(/not found under/);
  });

  it("rejects a manifest name that does not match the directory", () => {
    withDefinition({ "agent.json": validManifest.replace('"worker"', '"other"') }, (dir) => {
      expect(catchError(() => loadDefinition("worker", dir)).message).toMatch(/does not match/);
    });
  });

  it("collects every manifest problem in one error", () => {
    withDefinition({
      "agent.json": JSON.stringify({
        name: "worker",
        clone_mode: "bogus",
        tools: "not-an-array",
        resources: { cpu: -1, memory: "a lot" },
      }),
    }, (dir) => {
      const message = catchError(() => loadDefinition("worker", dir)).message;
      expect(message).toMatch(/clone_mode/);
      expect(message).toMatch(/'tools'/);
      expect(message).toMatch(/resources\.cpu/);
      expect(message).toMatch(/resources\.memory/);
    });
  });

  it("rejects a tool the merged catalog does not declare", () => {
    withDefinition(
      { "agent.json": validManifest.replace('"report_progress"', '"unstated_tool"') },
      (dir) => {
        expect(catchError(() => loadDefinition("worker", dir)).message).toMatch(/unstated_tool/);
      },
    );
  });

  it("a catalog extension may add tools but never shadow the default catalog", () => {
    withDefinition({
      "agent.json": validManifest,
      "tool-catalog.json": JSON.stringify({ tools: { report_progress: TOOLS_CATALOG.tools.report_progress } }),
    }, (dir) => {
      expect(catchError(() => loadDefinition("worker", dir)).message)
        .toMatch(/already exists in the default tool catalog/);
    });

    withDefinition({
      "agent.json": validManifest.replace('"report_progress"', '"report_legal_review"'),
      "tool-catalog.json": JSON.stringify({
        tools: {
          report_legal_review: {
            carrier: "communication",
            kind: "escalation",
            description: "Escalate a legal review",
            fields: [{ name: "commentUrl", type: "string", required: false }],
          },
        },
      }),
    }, (dir) => {
      expect(loadDefinition("worker", dir).toolCatalog.tools.report_legal_review).toBeDefined();
    });
  });

  it("validates credential bindings and loads well-formed ones", () => {
    withDefinition({
      "agent.json": validManifest,
      "credentials.json": JSON.stringify({ bindings: [{ name: "pat", env: "GIT_CLONE_TOKEN_FILE" }] }),
    }, (dir) => {
      expect(catchError(() => loadDefinition("worker", dir)).message).toMatch(/bindings\[0\]/);
    });

    withDefinition({
      "agent.json": validManifest,
      "credentials.json": JSON.stringify({
        bindings: [{ name: "pat", env: "GIT_CLONE_TOKEN_FILE", target: "/run/secrets/pat.txt" }],
      }),
    }, (dir) => {
      expect(loadDefinition("worker", dir).credentials).toEqual([
        { name: "pat", env: "GIT_CLONE_TOKEN_FILE", target: "/run/secrets/pat.txt" },
      ]);
    });
  });
});

describe("materializeAgentProfile", () => {
  it("writes agent.json, the merged catalog, credential bindings and assets", () => {
    withDefinition({
      "agent.json": validManifest,
      "credentials.json": JSON.stringify({
        bindings: [{ name: "pat", env: "GIT_CLONE_TOKEN_FILE", target: "/run/secrets/pat.txt" }],
      }),
      "APPEND_SYSTEM.md": "system rules\n",
    }, (dir) => {
      materializeAgentProfile("worker", join(dir, "out"), { definitionsDir: dir });
      const out = join(dir, "out");
      expect(JSON.parse(readFileSync(join(out, "agent.json"), "utf8")).name).toBe("worker");
      expect(JSON.parse(readFileSync(join(out, "tools-catalog.json"), "utf8")).tools.report_progress).toBeDefined();
      expect(JSON.parse(readFileSync(join(out, "credentials.json"), "utf8")).bindings).toHaveLength(1);
      expect(readFileSync(join(out, "APPEND_SYSTEM.md"), "utf8")).toContain("system rules");
      expect(existsSync(join(out, "mcp.json"))).toBe(true);
    });
  });

  it("omits credentials.json when the definition has no bindings", () => {
    withDefinition({ "agent.json": validManifest }, (dir) => {
      materializeAgentProfile("worker", join(dir, "out"), { definitionsDir: dir });
      expect(existsSync(join(dir, "out", "credentials.json"))).toBe(false);
    });
  });

  it("materializeProfile copies nested asset trees verbatim", () => {
    const profile = loadDefinition("azh-worker", FIXTURES);
    const target = tempDir();
    try {
      materializeProfile(profile, target);
      expect(JSON.parse(readFileSync(join(target, "agent.json"), "utf8")).clone_mode).toBe("branch-continue");
      expect(readFileSync(join(target, "skills", "grilling", "SKILL.md"), "utf8"))
        .toContain("Interview the user relentlessly");
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  });
});
