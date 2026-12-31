export const CLONE_MODES = ["none", "plain", "branch-continue", "pinned-review"] as const;
export type CloneMode = (typeof CLONE_MODES)[number];

export type GitRunner = (args: string[], options?: { cwd?: string; env?: Record<string, string> }) => string;

export class EntryError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number) {
    super(message);
    this.exitCode = exitCode;
    this.name = "EntryError";
  }
}

export class UnknownCloneModeError extends EntryError {
  constructor(cloneMode: string, manifestPath: string) {
    super(`agent-entry: unknown clone_mode '${cloneMode}' in ${manifestPath}`, 78);
    this.name = "UnknownCloneModeError";
  }
}

export class WorkspaceReuseError extends EntryError {
  constructor() {
    super("agent-entry: /workspace not empty — refusing to reuse a workspace for a review", 70);
    this.name = "WorkspaceReuseError";
  }
}

export class ReviewSourceUnavailableError extends EntryError {
  constructor(detail: string) {
    super(`agent-entry: review_source_unavailable: ${detail}`, 75);
    this.name = "ReviewSourceUnavailableError";
  }
}

export interface EntryDeps {
  env: NodeJS.ProcessEnv;
  cloneMode: CloneMode;
  token: string | null;
  workspace: string;
  git: GitRunner;
  isWorkspaceEmpty: () => boolean;
  writeReviewDiff: (diff: string) => void;
  makeReadOnly: (path: string) => void;
  log: (line: string) => void;
}

export type EntryPlan =
  | { kind: "passthrough" }
  | { kind: "prepared" };

/** The image-internal git credential helper path, baked by docker/runtime.Dockerfile.
 * Declared in the worker-integration contract (docs/worker-integration.md). */
export const CLONE_CREDENTIAL_HELPER = "/usr/local/bin/git-credential-pat-file";

/**
 * The clone prelude policy, parameterized by the agent manifest's clone_mode. The token
 * lives ONLY in the host-managed secret file — git authenticates through the credential
 * helper answering from that file, so the token never enters any remote URL, argv, env
 * var, git config, or image layer. Fork code is untrusted: nothing from the checkout is
 * executed.
 */
export function prepareWorkspace(deps: EntryDeps): EntryPlan {
  const { env, cloneMode, git, log, workspace } = deps;

  if (cloneMode === "none") return { kind: "passthrough" };

  if (cloneMode === "pinned-review") {
    preparePinnedReview(deps);
    return { kind: "prepared" };
  }

  const repo = env.GIT_CLONE_REPO;
  if (repo) {
    if (!deps.isWorkspaceEmpty()) {
      log("agent-entry: /workspace not empty — keeping the existing workspace (retry reuse)\n");
      return { kind: "prepared" };
    }
    if (!deps.token)
      throw new EntryError(
        "agent-entry: GIT_CLONE_TOKEN_FILE is required and must hold a token — refusing to run without the repository clone", 1);
    const cloneUrl = `https://github.com/${repo}.git`;
    if (cloneMode === "branch-continue") {
      const branch = env.GIT_CLONE_BRANCH;
      if (!branch)
        throw new EntryError("agent-entry: GIT_CLONE_BRANCH is required (branch-continue)", 1);
      try {
        git(["-c", `credential.helper=${CLONE_CREDENTIAL_HELPER}`, "clone", "--branch", branch, cloneUrl, workspace],
          { env: { GIT_TERMINAL_PROMPT: "0" } });
      } catch {
        throw new EntryError(`agent-entry: fix_branch_unavailable: branch ${branch} cannot be cloned from ${repo}`, 75);
      }
      log(`agent-entry: cloned ${repo} branch ${branch} into ${workspace}\n`);
    } else {
      git(["-c", `credential.helper=${CLONE_CREDENTIAL_HELPER}`, "clone", cloneUrl, workspace],
        { env: { GIT_TERMINAL_PROMPT: "0" } });
      log(`agent-entry: cloned ${repo} into ${workspace}\n`);
    }

    if (cloneMode === "branch-continue") {
      const authorName = env.GIT_AUTHOR_NAME;
      const authorEmail = env.GIT_AUTHOR_EMAIL;
      if (!authorName)
        throw new EntryError("agent-entry: GIT_AUTHOR_NAME is required", 1);
      if (!authorEmail)
        throw new EntryError("agent-entry: GIT_AUTHOR_EMAIL is required", 1);
      git(["-C", workspace, "config", "user.name", authorName]);
      git(["-C", workspace, "config", "user.email", authorEmail]);
      git(["-C", workspace, "config", "credential.helper", CLONE_CREDENTIAL_HELPER]);
    }
  }
  return { kind: "prepared" };
}

function preparePinnedReview(deps: EntryDeps): void {
  const { env, git, log, workspace } = deps;
  const repo = env.GIT_CLONE_REPO;
  if (!repo) return;

  if (!deps.isWorkspaceEmpty()) throw new WorkspaceReuseError();
  if (!deps.token)
    throw new EntryError(
      "agent-entry: GIT_CLONE_TOKEN_FILE is required and must hold a token — refusing to clone", 1);
  const headSha = env.REVIEW_HEAD_SHA;
  if (!headSha)
    throw new EntryError("agent-entry: REVIEW_HEAD_SHA is required (the pinned review head)", 1);
  const defaultBranch = env.GIT_DEFAULT_BRANCH;
  if (!defaultBranch)
    throw new EntryError(
      "agent-entry: GIT_DEFAULT_BRANCH is required — the reviewer derives the review base itself via merge-base", 1);

  // azh-agents#14: the PR-head fetch needs credentials after the clone; the helper rides
  // inline on the clone (no token in any URL) and is persisted in the repo config so the
  // fetch answers from the token file pointer — the token never enters the remote URL or
  // the persisted config as a value.
  git(["-c", `credential.helper=${CLONE_CREDENTIAL_HELPER}`, "clone", "--no-checkout",
    `https://github.com/${repo}.git`, workspace], { env: { GIT_TERMINAL_PROMPT: "0" } });
  git(["-C", workspace, "config", "credential.helper", CLONE_CREDENTIAL_HELPER]);

  const prNumber = env.REVIEW_PR_NUMBER;
  const fetchEnv = { GIT_TERMINAL_PROMPT: "0" };
  let fetched = false;
  if (prNumber) {
    try {
      git(["-C", workspace, "fetch", "--quiet", "origin", `refs/pull/${prNumber}/head:refs/review/head`],
        { env: fetchEnv });
      fetched = true;
    } catch { /* fall through to the raw SHA fetch */ }
  }
  if (!fetched) {
    try {
      git(["-C", workspace, "fetch", "--quiet", "origin", headSha], { env: fetchEnv });
    } catch {
      throw new ReviewSourceUnavailableError(`cannot fetch PR #${prNumber ?? "?"} head ${headSha}`);
    }
  }

  try {
    git(["-C", workspace, "cat-file", "-e", `${headSha}^{commit}`]);
  } catch {
    throw new ReviewSourceUnavailableError(`pinned head ${headSha} is not present after fetch`);
  }
  let reviewBase: string;
  try {
    reviewBase = git(["-C", workspace, "merge-base", `origin/${defaultBranch}`, headSha]).trim();
  } catch {
    throw new ReviewSourceUnavailableError(
      `cannot derive the review base: merge-base origin/${defaultBranch} ${headSha}`);
  }
  try {
    git(["-C", workspace, "cat-file", "-e", `${reviewBase}^{commit}`]);
  } catch {
    throw new ReviewSourceUnavailableError(`derived review base ${reviewBase} is not present`);
  }

  git(["-C", workspace, "-c", "advice.detachedHead=false", "checkout", "--quiet", "--detach", headSha]);

  let diff: string;
  try {
    diff = git(["-C", workspace, "diff", "--no-color", `${reviewBase}..${headSha}`]);
  } catch {
    throw new ReviewSourceUnavailableError(`cannot form diff ${reviewBase}..${headSha}`);
  }
  deps.writeReviewDiff(diff);

  deps.makeReadOnly(workspace);
  log(`agent-entry: checked out ${headSha} (base ${reviewBase}) for ${repo}\n`);
}
