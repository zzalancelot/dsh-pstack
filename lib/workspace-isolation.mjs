// Generated from src/host by npm run build.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
function git(cwd, args, index, input) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  return execFileSync("git", [
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.untrackedCache=false",
    "-c",
    "submodule.recurse=false",
    ...args
  ], {
    cwd,
    env: {
      ...env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
      ...index ? { GIT_INDEX_FILE: index } : {}
    },
    timeout: 3e4,
    maxBuffer: 16 * 1024 * 1024,
    input,
    stdio: ["pipe", "pipe", "pipe"]
  });
}
function repository(cwd) {
  const path = realpathSync(cwd);
  if (git(path, ["rev-parse", "--show-toplevel"]).toString().trim() !== path || /^(filter\.|core\.(worktree|sparsecheckout)|extensions\.worktreeconfig)/im.test(
    git(path, ["config", "--name-only", "--list"]).toString()
  ) || /^160000 /m.test(git(path, ["ls-files", "--stage"]).toString()))
    throw new Error("Unsupported repository for isolation");
  return git(path, ["rev-parse", "--verify", "HEAD"]).toString().trim();
}
function clean(cwd) {
  const head = repository(cwd);
  if (git(cwd, ["status", "--porcelain=v1", "--untracked-files=all"]).length)
    throw new Error("Workspace has undelivered changes");
  return head;
}
function prepareWorkspace(cwd, request) {
  const root = realpathSync(cwd);
  if (request.authorized !== true || !["build", "candidate"].includes(request.purpose) || request.sharedFiles || request.handoff || request.sharedRuntime) return { mode: "shared", path: root };
  const base = clean(root);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pstack-worktree-")));
  const path = join(dir, "work");
  git(root, ["worktree", "add", "--detach", path, base]);
  const manifest = { root, path, base, gitDir: git(path, ["rev-parse", "--absolute-git-dir"]).toString().trim() };
  writeFileSync(join(dir, "baseline.json"), JSON.stringify(manifest), { flag: "wx", mode: 384 });
  return { mode: "isolated", path, base };
}
function snapshot(path, base) {
  const dir = mkdtempSync(join(tmpdir(), "pstack-index-"));
  const index = join(dir, "index");
  try {
    git(path, ["read-tree", base], index);
    git(path, ["add", "-N", "--all", "--", ".", ":(exclude,glob)**/.pstack/**"], index);
    const args = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", base];
    const names = git(path, [...args, "--name-only", "-z"], index).toString().split("\0").filter(Boolean);
    if (names.some((n) => /(^|\/)(\.git|\.pstack|\.env(?:\..*)?|\.gitmodules)(\/|$)/i.test(n)) || /^:[0-7]{6} (120000|160000) /m.test(git(path, [...args, "--raw"], index).toString()))
      throw new Error("Unsupported metadata, link or submodule change");
    const patch = git(path, [...args, "--binary", "--full-index", "--no-color"], index);
    const digest = createHash("sha256").update(base).update(patch).digest("hex");
    return { names, patch, digest };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function inspectWorkspace(cwd, copy) {
  const root = realpathSync(cwd), path = realpathSync(copy);
  const meta = JSON.parse(readFileSync(join(dirname(path), "baseline.json"), "utf8"));
  if (meta.root !== root || meta.path !== path || root === path || repository(path) !== meta.base || git(path, ["rev-parse", "--absolute-git-dir"]).toString().trim() !== meta.gitDir || realpathSync(git(path, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).toString().trim()) !== realpathSync(git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).toString().trim()))
    throw new Error("Worktree baseline mismatch");
  if (git(path, ["diff", "--cached", "--name-only", meta.base]).length)
    throw new Error("Review staged worktree changes separately");
  return { base: meta.base, ...snapshot(path, meta.base) };
}
function integrateWorkspace(cwd, copy, approved, verify) {
  const [command, ...args] = verify;
  if (!command) throw new Error("Explicit verification command required");
  const { base, patch, digest, names } = inspectWorkspace(cwd, copy);
  if (digest !== approved || !patch.length) throw new Error("Empty or unreviewed worktree diff");
  if (clean(cwd) !== base) throw new Error("Main baseline changed");
  git(cwd, ["apply", "--check", "-"], void 0, patch);
  git(cwd, ["apply", "-"], void 0, patch);
  const unchanged = () => repository(cwd) === base && !git(cwd, ["diff", "--cached", "--name-only", base]).length && snapshot(cwd, base).digest === digest && inspectWorkspace(cwd, copy).digest === digest;
  if (!unchanged()) throw new Error("Files changed before verification");
  execFileSync(command, args, { cwd, stdio: "inherit", timeout: 6e5 });
  if (!unchanged())
    throw new Error("Files changed during integration; verification invalidated");
  return { verified: true, names, digest, retained: copy };
}
export {
  inspectWorkspace,
  integrateWorkspace,
  prepareWorkspace
};
