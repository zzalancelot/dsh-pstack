// Generated from src/host by npm run build.
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { safePath } from "./workspace-scopes.mjs";
function git(cwd, ...args) {
  return gitRaw(cwd, ...args).toString("utf8");
}
function gitRaw(cwd, ...args) {
  return execFileSync("git", [
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "commit.gpgSign=false",
    "-c",
    "user.name=pStack",
    "-c",
    "user.email=local@invalid",
    ...args
  ], {
    cwd,
    timeout: 15e3,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "1" }
  });
}
const split = (raw) => raw.split("\0").filter(Boolean);
function publicFile(name) {
  return !!name && !name.startsWith("/") && !name.includes("\\") && !/(^|\/)(?:\.{1,2}|\.git[^/]*|\.pstack|\.codex|\.ssh|\.aws|\.env[^/]*|\.npmrc|\.netrc|node_modules|artifacts|credentials?[^/]*|secrets?[^/]*|id_rsa|id_ed25519|[^/]+\.(pem|key|p12|pfx))($|\/)/i.test(name);
}
function bytes(cwd, name) {
  if (!publicFile(name) || !safePath(cwd, name)) throw new Error("Unsafe workspace path");
  const file = join(cwd, name), stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("Unsupported workspace entry");
  const b = readFileSync(file);
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|password)\s*[:=]\s*['"]?[\w+\-/.]{16,}/i.test(b.toString())) throw new Error("Sensitive workspace entry");
  return b;
}
const digest = (b) => createHash("sha256").update(b).digest("hex");
function rootFor(w) {
  if (w.backend !== "git" || !/^[a-f0-9-]{36}$/.test(w.id)) throw new Error("Invalid worktree identity");
  const path = join(w.root, ".pstack", "isolates", w.id);
  if (!safePath(w.root, path) || w.cwd !== join(path, "work") || !safePath(w.root, w.cwd)) throw new Error("Untrusted worktree");
  return path;
}
function taskCwd(tree, t) {
  const w = t.space;
  if (!w) return tree.cwd;
  if (w.root !== tree.cwd) throw new Error("Wrong worktree root");
  const folder = rootFor(w);
  if (readFileSync(join(folder, "owner"), "utf8") !== w.id) throw new Error("Wrong worktree identity");
  return w.cwd;
}
function snapshot(root, paths, source = root) {
  const id = randomUUID(), folder = join(root, ".pstack", "isolates", id), repo = join(folder, "snapshot"), cwd = join(folder, "work");
  if (!safePath(root, folder) || existsSync(folder)) throw new Error("Unsafe worktree parent");
  mkdirSync(repo, { recursive: true, mode: 448 });
  try {
    writeFileSync(join(folder, "owner"), id, { flag: "wx", mode: 384 });
    git(repo, "init", "--quiet");
    let size = 0;
    for (const name of new Set(paths)) {
      if (!publicFile(name)) continue;
      const b = bytes(source, name);
      if (!b) continue;
      if ((size += b.length) > 128 * 1024 * 1024) throw new Error("Workspace exceeds snapshot budget");
      const target = join(repo, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, b, { mode: lstatSync(join(source, name)).mode & 511, flag: "wx" });
    }
    git(repo, "add", "-f", "--", ".");
    git(repo, "commit", "--quiet", "--allow-empty", "-m", "Private task snapshot");
    const base = git(repo, "rev-parse", "HEAD").trim();
    git(repo, "worktree", "add", "--quiet", "--detach", cwd, base);
    return { backend: "git", root, id, cwd, base };
  } catch (e) {
    rmSync(folder, { recursive: true, force: true });
    throw e;
  }
}
function put(cwd, name, b) {
  if (!publicFile(name) || !safePath(cwd, name)) throw new Error("Unsafe candidate");
  mkdirSync(dirname(join(cwd, name)), { recursive: true });
  writeFileSync(join(cwd, name), b);
}
const gitProvider = {
  create(root, extra = []) {
    if (resolve(root) !== root || !existsSync(join(root, ".git")) || git(root, "rev-parse", "--show-prefix").trim()) throw new Error("Expected Git project root");
    const paths = split(git(root, "ls-files", "--cached", "-z"));
    return snapshot(root, [...paths, ...extra]);
  },
  checkpoint(w) {
    rootFor(w);
    const names = this.diff(w);
    if (!names.length) return w.base;
    git(w.cwd, "add", "-f", "--", ...names);
    return git(w.cwd, "write-tree").trim();
  },
  fork(w) {
    return this.restore(w, this.checkpoint(w));
  },
  restore(w, rev) {
    rootFor(w);
    if (!/^[a-f0-9]{40,64}$/.test(rev)) throw new Error("Invalid private revision");
    const candidate = snapshot(w.root, []);
    try {
      for (const name of split(git(w.cwd, "ls-tree", "-r", "-z", "--name-only", rev))) {
        const source = gitRaw(w.cwd, "cat-file", "blob", rev + ":" + name);
        put(candidate.cwd, name, source);
      }
      const result = snapshot(w.root, split(git(candidate.cwd, "ls-files", "--others", "-z")), candidate.cwd);
      return result;
    } finally {
      this.discard(candidate);
    }
  },
  diff(w) {
    rootFor(w);
    const names = /* @__PURE__ */ new Set([...split(git(w.cwd, "diff", "--name-only", "-z", w.base)), ...split(git(w.cwd, "ls-files", "--others", "-z"))]);
    return [...names].filter((n) => !n.startsWith(".pstack/")).map((n) => {
      if (!bytes(w.cwd, n)) throw new Error("Deletion not authorized");
      return n;
    });
  },
  merge(w, source, scopes) {
    rootFor(w);
    for (const path of this.diff(source)) {
      if (!scopes.some((s) => s === path || path.startsWith(s + "/"))) throw new Error("Out of scope change");
      const before = bytes(join(rootFor(source), "snapshot"), path), current = bytes(w.cwd, path);
      if (before ? !current?.equals(before) : current) throw new Error("Integration conflict");
      put(w.cwd, path, bytes(source.cwd, path));
    }
  },
  discard(w) {
    const path = rootFor(w);
    if (!existsSync(path)) return;
    if (readFileSync(join(path, "owner"), "utf8") !== w.id) throw new Error("Invalid discard target");
    rmSync(path, { recursive: true });
  }
};
const unsupported = () => {
  throw new Error("Shared workspace cannot branch");
};
const sharedProvider = {
  create: (root) => ({ backend: "shared", root, cwd: root, id: "shared", base: "" }),
  checkpoint: unsupported,
  fork: unsupported,
  restore: unsupported,
  diff: unsupported,
  merge: unsupported,
  discard: () => {
  }
};
function permissions(t) {
  return JSON.stringify([t.mode, t.permissionMode, t.parentReadOnly, t.shellApproved, t.requiredMode]);
}
function checkpointTask(tree, t) {
  if (!t.space || !t.memberId || !t.sessionId || !t.generation || !t.revision || t.status !== "parked" || t.granted || t.resourceLease || t.holdSlot || t.checkpoint?.hold || t.pendingReport || t.boardWait || t.resumePoint && !t.resumePoint.consumed) return;
  const approval = tree.data.goals?.find((g) => g.id === t.goalId)?.approvals.find((a) => a.id === t.approvalId);
  if (!t.paused && approval?.kind !== "question") return;
  taskCwd(tree, t);
  const files = gitProvider.diff(t.space);
  if (files.some((p) => !t.writeScopes.some((s) => s === p || p.startsWith(s + "/")))) throw new Error("Checkpoint scope mismatch");
  t.resumePoint = {
    at: Date.now(),
    task: t.id,
    revision: t.revision,
    space: t.space.id,
    base: t.space.base,
    snapshot: gitProvider.checkpoint(t.space),
    session: t.sessionId,
    member: t.memberId,
    generation: t.generation,
    permission: permissions(t),
    approval: approval?.id ?? null,
    files,
    effects: (t.activity ?? []).map((a) => a.callId)
  };
  t.suspension ??= { at: Date.now(), sessionId: t.sessionId, generation: t.generation, scopes: [...t.writeScopes], checks: t.checks?.map((c) => c.id) ?? [] };
  t.checks = [];
}
function checkResume(tree, t) {
  const point = t.resumePoint;
  if (!point || point.consumed) return;
  const g = tree.data.goals?.find((g2) => g2.id === t.goalId);
  if (!t.space || point.space !== t.space.id || t.space.base !== point.base || point.task !== t.id || point.member !== t.memberId || point.session !== t.sessionId || point.revision !== g?.revision || g.status === "cancelled" || t.resourceLease || point.permission !== permissions(t) || t.approvalId || t.paused || point.approval && !g.approvals.some((a) => a.id === point.approval && a.status === "answered" && a.revision === g.revision) || JSON.stringify(point.effects) !== JSON.stringify((t.activity ?? []).map((a) => a.callId)) || gitProvider.checkpoint(t.space) !== point.snapshot) throw new Error("Stale checkpoint or authority");
  for (const file of /* @__PURE__ */ new Set([...point.files, ...t.readFiles ?? [], ...t.outputFile ? [t.outputFile] : []])) {
    if (!publicFile(file)) throw new Error("Invalid checkpoint path");
    const base = join(rootFor(t.space), "snapshot");
    if (lstatSync(join(base, file), { throwIfNoEntry: false })?.isDirectory()) throw new Error("Directory evidence requires fresh review");
    const expected = bytes(base, file), actual = bytes(tree.cwd, file);
    if (expected ? !actual?.equals(expected) : actual) throw new Error("Checkpoint source changed");
  }
  point.consumed = Date.now();
}
function provision(tree, t) {
  if (t.space) {
    taskCwd(tree, t);
    return;
  }
  if (!tree.data.team?.isolated || !tree.data.goals?.some((g) => g.id === t.goalId && g.teamId)) return;
  if (t.reuseTaskId) throw new Error("Named session reuse requires its original workspace");
  if (t.sessionId) throw new Error("Cannot move an existing shared session");
  const w = gitProvider.create(tree.cwd, tree.data.team.published);
  try {
    if (t.role === "acceptance") for (const other of tree.data.tasks) {
      if (other.goalId === t.goalId && other.revision === t.revision && other.status === "completed" && !other.retriedBy && other.space && other.role !== "acceptance")
        gitProvider.merge(w, other.space, other.writeScopes);
    }
    t.space = w;
    t.freshSession = true;
  } catch (e) {
    gitProvider.discard(w);
    throw e;
  }
}
export {
  bytes,
  checkResume,
  checkpointTask,
  digest,
  git,
  gitProvider,
  provision,
  publicFile,
  put,
  sharedProvider,
  taskCwd
};
