import { describe, expect, it } from "vitest";
import {
  prepareWorkspace,
  EntryError,
  WorkspaceReuseError,
  ReviewSourceUnavailableError,
} from "./entry.ts";
import type { EntryDeps } from "./entry.ts";

interface GitCall { args: string[]; env: Record<string, string> | undefined }

interface DepsHarness {
  deps: EntryDeps;
  gitCalls: GitCall[];
  logs: string[];
  diffs: string[];
  readOnly: string[];
}

type GitBehavior = (args: string[]) => string;

const defaultGit: GitBehavior = (args) => {
  if (args.includes("merge-base")) return "base-sha";
  return "";
};

function makeDeps(options: {
  git?: GitBehavior;
} & Partial<Omit<EntryDeps, "git">> = {}): DepsHarness {
  const gitCalls: GitCall[] = [];
  const logs: string[] = [];
  const diffs: string[] = [];
  const readOnly: string[] = [];
  const { git: gitBehavior, ...depsOverrides } = options;
  const behavior = gitBehavior ?? defaultGit;
  const deps: EntryDeps = {
    env: { GIT_CLONE_REPO: "acme/widgets" },
    cloneMode: "plain",
    token: "tok",
    workspace: "/workspace",
    git: (args, gitOptions) => {
      gitCalls.push({ args, env: gitOptions?.env });
      return behavior(args);
    },
    isWorkspaceEmpty: () => true,
    writeReviewDiff: (diff) => diffs.push(diff),
    makeReadOnly: (path) => readOnly.push(path),
    log: (line) => logs.push(line),
    ...depsOverrides,
  };
  return { deps, gitCalls, logs, diffs, readOnly };
}

describe("prepareWorkspace", () => {
  it("clone_mode none passes through without any git call", () => {
    const { deps, gitCalls } = makeDeps({ cloneMode: "none", token: null });
    expect(prepareWorkspace(deps)).toEqual({ kind: "passthrough" });
    expect(gitCalls).toEqual([]);
  });

  it("plain clones through the inline credential helper — no token in any argv", () => {
    const { deps, gitCalls, logs } = makeDeps({ cloneMode: "plain" });
    prepareWorkspace(deps);
    expect(gitCalls[0]!.args).toEqual([
      "-c", "credential.helper=/usr/local/bin/git-credential-pat-file",
      "clone", "https://github.com/acme/widgets.git", "/workspace",
    ]);
    expect(logs.join()).toMatch(/cloned acme\/widgets into \/workspace/);
    // P7: the token never enters any argv — no embedded-token URL, no post-clone scrub
    for (const call of gitCalls) {
      expect(JSON.stringify(call.args)).not.toContain("tok");
    }
  });

  it("branch-continue clones the agent branch and configures the identity and the credential helper", () => {
    const { deps, gitCalls } = makeDeps({
      cloneMode: "branch-continue",
      env: { GIT_CLONE_REPO: "acme/widgets", GIT_CLONE_BRANCH: "agent/42", GIT_AUTHOR_NAME: "Agent", GIT_AUTHOR_EMAIL: "agent@x" },
    });
    prepareWorkspace(deps);
    expect(gitCalls[0]!.args).toEqual([
      "-c", "credential.helper=/usr/local/bin/git-credential-pat-file",
      "clone", "--branch", "agent/42", "https://github.com/acme/widgets.git", "/workspace",
    ]);
    for (const call of gitCalls) {
      expect(JSON.stringify(call.args)).not.toContain("tok");
    }
    const configCalls = gitCalls.filter((call) => call.args[0] === "-C" && call.args[2] === "config");
    expect(configCalls.map((call) => call.args.slice(3).join(" "))).toEqual([
      "user.name Agent", "user.email agent@x", "credential.helper /usr/local/bin/git-credential-pat-file",
    ]);
  });

  it("branch-continue fails without the branch and without the author identity", () => {
    const noBranch = makeDeps({
      cloneMode: "branch-continue",
      env: { GIT_CLONE_REPO: "acme/widgets", GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@x" },
    });
    expect(() => prepareWorkspace(noBranch.deps)).toThrow(/GIT_CLONE_BRANCH is required/);

    const noAuthor = makeDeps({
      cloneMode: "branch-continue",
      env: { GIT_CLONE_REPO: "acme/widgets", GIT_CLONE_BRANCH: "agent/42" },
    });
    expect(() => prepareWorkspace(noAuthor.deps)).toThrow(/GIT_AUTHOR_NAME is required/);
  });

  it("a branch that cannot be cloned fails closed with fix_branch_unavailable (75)", () => {
    const { deps } = makeDeps({
      cloneMode: "branch-continue",
      env: { GIT_CLONE_REPO: "acme/widgets", GIT_CLONE_BRANCH: "agent/42", GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@x" },
      git: () => { throw new Error("not found"); },
    });
    expect(() => prepareWorkspace(deps)).toThrow(EntryError);
    try {
      prepareWorkspace(deps);
      expect.unreachable();
    } catch (error) {
      expect((error as EntryError).exitCode).toBe(75);
      expect((error as Error).message).toMatch(/fix_branch_unavailable.*agent\/42/);
    }
  });

  it("refuses to run without the repository clone when the token is missing", () => {
    const { deps } = makeDeps({ cloneMode: "plain", token: null });
    try {
      prepareWorkspace(deps);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EntryError);
      expect((error as EntryError).exitCode).toBe(1);
    }
  });

  it("keeps an existing workspace on retry reuse (plain)", () => {
    const { deps, gitCalls, logs } = makeDeps({ cloneMode: "plain", isWorkspaceEmpty: () => false });
    expect(prepareWorkspace(deps)).toEqual({ kind: "prepared" });
    expect(gitCalls).toEqual([]);
    expect(logs.join()).toMatch(/keeping the existing workspace/);
  });

  it("pinned-review: no-checkout clone, PR head fetch fallback, base derivation, pinned checkout, diff, read-only", () => {
    const { deps, gitCalls, diffs, readOnly, logs } = makeDeps({
      cloneMode: "pinned-review",
      env: {
        GIT_CLONE_REPO: "acme/widgets",
        REVIEW_HEAD_SHA: "abc123",
        GIT_DEFAULT_BRANCH: "main",
        REVIEW_PR_NUMBER: "7",
      },
      git: (args) => {
        if (args.some((a) => a.startsWith("refs/pull/"))) throw new Error("fork head");
        if (args.includes("merge-base")) return "base-sha";
        return "";
      },
    });
    prepareWorkspace(deps);
    const args = gitCalls.map((call) => call.args);
    expect(args.some((a) => a.includes("--no-checkout"))).toBe(true);
    // azh-agents#14: the PR-head fetch needs credentials after the clone; the helper
    // rides inline on the clone and is persisted in the repo config so the fetch
    // answers from the token file pointer.
    expect(args.some((a) => a.includes("config") && a.includes("credential.helper"))).toBe(true);
    // P7: the token never enters any argv — the clone URL is clean
    for (const call of gitCalls) {
      expect(JSON.stringify(call.args)).not.toContain("tok");
    }
    expect(args.some((a) => a.some((x) => x.startsWith("refs/pull/7/")))).toBe(true);
    expect(args.some((a) => a.includes("fetch") && a.includes("abc123"))).toBe(true);
    expect(args.some((a) => a.includes("merge-base") && a.includes("origin/main"))).toBe(true);
    expect(args.some((a) => a.includes("--detach") && a.includes("abc123"))).toBe(true);
    expect(diffs).toEqual([""]);
    expect(readOnly).toEqual(["/workspace"]);
    expect(logs.join()).toMatch(/checked out abc123 \(base base-sha\) for acme\/widgets/);
  });

  it("pinned-review refuses a reused workspace", () => {
    const { deps } = makeDeps({ cloneMode: "pinned-review", isWorkspaceEmpty: () => false });
    expect(() => prepareWorkspace(deps)).toThrow(WorkspaceReuseError);
  });

  it("pinned-review fails closed when the pinned head is unresolvable", () => {
    const { deps } = makeDeps({
      cloneMode: "pinned-review",
      env: { GIT_CLONE_REPO: "acme/widgets", REVIEW_HEAD_SHA: "abc123", GIT_DEFAULT_BRANCH: "main" },
      git: (args) => {
        if (args.some((a) => a.includes("cat-file"))) throw new Error("head vanished");
        return "";
      },
    });
    try {
      prepareWorkspace(deps);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ReviewSourceUnavailableError);
      expect((error as EntryError).exitCode).toBe(75);
      expect((error as Error).message).toMatch(/pinned head abc123 is not present/);
    }
  });

  it("pinned-review requires the default branch to derive the base locally", () => {
    const { deps } = makeDeps({
      cloneMode: "pinned-review",
      env: { GIT_CLONE_REPO: "acme/widgets", REVIEW_HEAD_SHA: "abc123" },
    });
    try {
      prepareWorkspace(deps);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EntryError);
      expect((error as Error).message).toMatch(/GIT_DEFAULT_BRANCH is required/);
    }
  });

  it("pinned-review without GIT_CLONE_REPO is a passthrough-like prepared plan", () => {
    const { deps, gitCalls } = makeDeps({ cloneMode: "pinned-review", env: {} });
    expect(prepareWorkspace(deps)).toEqual({ kind: "prepared" });
    expect(gitCalls).toEqual([]);
  });

  it("clone and fetch run with GIT_TERMINAL_PROMPT disabled", () => {
    const { deps, gitCalls } = makeDeps({ cloneMode: "plain" });
    prepareWorkspace(deps);
    expect(gitCalls[0]!.env).toEqual({ GIT_TERMINAL_PROMPT: "0" });
  });
});
