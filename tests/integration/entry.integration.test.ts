import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { cleanupAll, initWorkspaceRepo } from "./helpers.ts";
import { prepareWorkspace, EntryError, WorkspaceReuseError, ReviewSourceUnavailableError } from "../../src/entry/entry.ts";
import type { EntryDeps } from "../../src/entry/entry.ts";

/**
 * The harness runs the entry policy against REAL git. The github clone URL
 * (`https://github.com/<owner>/<repo>.git` — P7: no token in any URL) is rewritten to
 * the local bare-origin fixture, so clone/fetch/merge-base/diff all execute for real.
 */
interface Harness {
  deps: EntryDeps;
  logs: string[];
  readOnly: string[];
}

function makeHarness(workspace: string, originDir: string, overrides: Partial<EntryDeps> = {}): Harness {
  const logs: string[] = [];
  const readOnly: string[] = [];
  const deps: EntryDeps = {
    env: {},
    cloneMode: "plain",
    token: "local-token",
    workspace,
    git: (args, options) =>
      execFileSync("git", rewriteUrls(args, originDir), {
        encoding: "utf8",
        ...(options?.cwd ? { cwd: options.cwd } : {}),
        ...(options?.env ? { env: { ...process.env, ...options.env } } : {}),
      }),
    isWorkspaceEmpty: () => {
      try { return readdirSync(workspace).length === 0; } catch { return true; }
    },
    writeReviewDiff: (diff) => {
      mkdirSync(join(workspace, ".review"), { recursive: true });
      writeFileSync(join(workspace, ".review", "diff.patch"), diff);
    },
    makeReadOnly: (path) => {
      for (const name of readdirSync(path)) {
        if (name.startsWith(".")) continue;
        chmodRecursive(join(path, name));
      }
      if (existsSync(join(path, ".git"))) chmodRecursive(join(path, ".git"));
      readOnly.push(path);
    },
    log: (line) => logs.push(line),
    ...overrides,
  };
  return { deps, logs, readOnly };
}

function rewriteUrls(args: string[], originDir: string): string[] {
  // P7: the clone rides after the inline "-c credential.helper=..." — match the
  // command anywhere in argv, not just at args[0]
  const touchesNetwork = args.some((a) => a === "clone" || a === "fetch" || a === "push" || a === "ls-remote");
  if (!touchesNetwork) return args;
  return args.map((arg) => {
    if (typeof arg !== "string") return arg;
    // the remote name rides to the local fixture: the production remote is a network
    // URL the local harness cannot reach
    if (arg === "origin") return originDir;
    if (/^https:\/\/(x-access-token:local-token@)?github\.com\/.+\.git$/.test(arg)) return originDir;
    return arg;
  });
}

function chmodRecursive(path: string): void {
  chmodSync(path, statSync(path).mode & ~0o222);
  if (!statSync(path).isDirectory()) return;
  for (const name of readdirSync(path)) chmodRecursive(join(path, name));
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}

const sibling = (origin: string, name: string): string => join(origin, "..", `${name}-${Date.now()}`);

function restoreWritable(root: string): void {
  const restore = (path: string): void => {
    try { chmodSync(path, statSync(path).mode | 0o700); } catch { /* gone */ }
    if (!statSync(path).isDirectory()) return;
    for (const name of readdirSync(path)) restore(join(path, name));
  };
  restore(root);
}

describe("agent entry clone prelude against a real git remote", () => {
  it("plain clones the default branch into an empty workspace — the remote URL never holds a token", () => {
    const { workspace, origin } = initWorkspaceRepo("entry-plain-");
    const target = sibling(origin, "clone-plain");
    try {
      const { deps, logs } = makeHarness(target, origin, {
        env: { GIT_CLONE_REPO: "acme/widgets" },
        cloneMode: "plain",
      });
      expect(prepareWorkspace(deps)).toEqual({ kind: "prepared" });
      expect(logs.join()).toMatch(/cloned acme\/widgets into/);
      expect(existsSync(join(target, "README.md"))).toBe(true);
      const remote = git(target, "remote", "get-url", "origin").trim();
      expect(remote).not.toMatch(/local-token/);
    } finally {
      cleanupAll([workspace, target]);
    }
  });

  it("branch-continue clones the agent branch, sets the identity and the credential helper", () => {
    const { workspace, origin } = initWorkspaceRepo("entry-branch-");
    git(workspace, "checkout", "-b", "agent/42");
    writeFileSync(join(workspace, "FEATURE.md"), "work\n");
    git(workspace, "add", ".");
    execFileSync("git", ["-C", workspace, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "feature"], { encoding: "utf8" });
    git(workspace, "push", "-u", "origin", "agent/42");

    const target = sibling(origin, "clone-branch");
    try {
      const { deps, logs } = makeHarness(target, origin, {
        env: {
          GIT_CLONE_REPO: "acme/widgets",
          GIT_CLONE_BRANCH: "agent/42",
          GIT_AUTHOR_NAME: "Agent",
          GIT_AUTHOR_EMAIL: "agent@x",
        },
        cloneMode: "branch-continue",
      });
      prepareWorkspace(deps);
      expect(logs.join()).toMatch(/cloned acme\/widgets branch agent\/42/);
      expect(git(target, "config", "user.name").trim()).toBe("Agent");
      expect(git(target, "config", "user.email").trim()).toBe("agent@x");
      expect(git(target, "config", "credential.helper").trim()).toBe("/usr/local/bin/git-credential-pat-file");
    } finally {
      cleanupAll([workspace, target]);
    }
  });

  it("a missing agent branch fails closed with fix_branch_unavailable (75)", () => {
    const { workspace, origin } = initWorkspaceRepo("entry-missing-");
    const target = sibling(origin, "clone-missing");
    mkdirSync(target, { recursive: true });
    try {
      const { deps } = makeHarness(target, origin, {
        env: {
          GIT_CLONE_REPO: "acme/widgets",
          GIT_CLONE_BRANCH: "agent/999-missing",
          GIT_AUTHOR_NAME: "A",
          GIT_AUTHOR_EMAIL: "a@x",
        },
        cloneMode: "branch-continue",
      });
      try {
        prepareWorkspace(deps);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(EntryError);
        expect((error as EntryError).exitCode).toBe(75);
        expect((error as Error).message).toMatch(/fix_branch_unavailable/);
      }
    } finally {
      cleanupAll([workspace, target]);
    }
  });

  it("pinned-review: fetches the PR head ref, derives the base via merge-base, pins the checkout and writes the diff", () => {
    const { workspace, origin } = initWorkspaceRepo("entry-review-");
    git(workspace, "checkout", "-b", "agent/7-review");
    writeFileSync(join(workspace, "REVIEWED.md"), "change\n");
    git(workspace, "add", ".");
    execFileSync("git", ["-C", workspace, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "review me"], { encoding: "utf8" });
    git(workspace, "push", "-u", "origin", "agent/7-review");
    const headSha = git(workspace, "rev-parse", "HEAD").trim();
    execFileSync("git", ["-C", origin, "update-ref", "refs/pull/7/head", headSha], { encoding: "utf8" });

    const target = sibling(origin, "review");
    try {
      const { deps } = makeHarness(target, origin, {
        env: {
          GIT_CLONE_REPO: "acme/widgets",
          REVIEW_HEAD_SHA: headSha,
          GIT_DEFAULT_BRANCH: "main",
          REVIEW_PR_NUMBER: "7",
        },
        cloneMode: "pinned-review",
      });
      prepareWorkspace(deps);
      const diff = readFileSync(join(target, ".review", "diff.patch"), "utf8");
      expect(diff).toMatch(/REVIEWED\.md/);
      expect(git(target, "rev-parse", "HEAD").trim()).toBe(headSha);
      expect(readFileSync(join(target, "REVIEWED.md"), "utf8")).toContain("change");
      const isReadOnly = (path: string) => (statSync(path).mode & 0o222) === 0;
      expect(isReadOnly(join(target, "README.md"))).toBe(true);
      expect(isReadOnly(join(target, ".git"))).toBe(true);
      expect(isReadOnly(join(target, ".review"))).toBe(false);
    } finally {
      restoreWritable(target);
      cleanupAll([workspace, target]);
    }
  });

  it("pinned-review refuses a reused workspace", () => {
    const { workspace, origin } = initWorkspaceRepo("entry-reuse-");
    try {
      const { deps } = makeHarness(origin, origin, {
        env: { GIT_CLONE_REPO: "acme/widgets", REVIEW_HEAD_SHA: "abc", GIT_DEFAULT_BRANCH: "main" },
        cloneMode: "pinned-review",
        isWorkspaceEmpty: () => false,
      });
      expect(() => prepareWorkspace(deps)).toThrow(WorkspaceReuseError);
    } finally {
      cleanupAll([workspace]);
    }
  });

  it("an unresolvable pinned head fails closed with review_source_unavailable (75)", () => {
    const { workspace, origin } = initWorkspaceRepo("entry-vanish-");
    const target = sibling(origin, "vanish");
    mkdirSync(target, { recursive: true });
    try {
      const { deps } = makeHarness(target, origin, {
        env: {
          GIT_CLONE_REPO: "acme/widgets",
          REVIEW_HEAD_SHA: "1111111111111111111111111111111111111111",
          GIT_DEFAULT_BRANCH: "main",
        },
        cloneMode: "pinned-review",
      });
      try {
        prepareWorkspace(deps);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(ReviewSourceUnavailableError);
        expect((error as EntryError).exitCode).toBe(75);
      }
    } finally {
      cleanupAll([workspace, target]);
    }
  });

  it("clone_mode none passes through without cloning", () => {
    const { workspace, origin } = initWorkspaceRepo("entry-none-");
    const target = sibling(origin, "none");
    mkdirSync(target, { recursive: true });
    try {
      const { deps, logs } = makeHarness(target, origin, { cloneMode: "none", token: null });
      expect(prepareWorkspace(deps)).toEqual({ kind: "passthrough" });
      expect(logs).toEqual([]);
      expect(existsSync(target)).toBe(true);
      expect(readdirSync(target)).toEqual([]);
    } finally {
      cleanupAll([workspace, target]);
    }
  });

  it("retry reuse keeps an existing workspace untouched", () => {
    const { workspace, origin } = initWorkspaceRepo("entry-retry-");
    const target = sibling(origin, "retry");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "existing.txt"), "keep me\n");
    try {
      const { deps, logs } = makeHarness(target, origin, {
        env: { GIT_CLONE_REPO: "acme/widgets" },
        cloneMode: "plain",
      });
      expect(prepareWorkspace(deps)).toEqual({ kind: "prepared" });
      expect(logs.join()).toMatch(/keeping the existing workspace/);
      expect(readFileSync(join(target, "existing.txt"), "utf8")).toContain("keep me");
    } finally {
      cleanupAll([workspace, target]);
    }
  });
});
