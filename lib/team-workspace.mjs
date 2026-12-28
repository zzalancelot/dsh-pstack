// Generated from src/host by npm run build.
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync, renameSync, linkSync, unlinkSync } from "node:fs";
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
    git(w.cwd, "read-tree", w.base);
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
      const proposed = bytes(source.cwd, path);
      if (current?.equals(proposed)) continue;
      if (before ? !current?.equals(before) : current) {
        if (!before || !current || [current, before, proposed].some((b) => b.includes(0))) throw new Error("Integration conflict: " + path);
        let merged;
        try {
          merged = gitRaw(w.cwd, "merge-file", "-p", "--", join(w.cwd, path), join(rootFor(source), "snapshot", path), join(source.cwd, path));
        } catch {
          throw new Error("Integration conflict: " + path);
        }
        put(w.cwd, path, merged);
      } else put(w.cwd, path, proposed);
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
function retiring(tree, t) {
  const g = tree.data.goals?.find((x) => x.id === t.goalId);
  const prior = g?.releasedBusiness;
  if (!g?.business || !prior?.publishedAt || prior.revision >= g.revision) return [];
  return prior.items.flatMap((c) => {
    const path = c.file;
    if (!c.generated || !path || g.business.items.some((n) => n.file === path)) return [];
    const body = bytes(tree.cwd, path);
    if (!body || !c.hash || digest(body) !== c.hash || tree.data.team?.managed?.[path] !== c.hash || !tree.data.tasks.some((a) => a.goalId === g.id && a.id === c.author && (a.contractTask?.kind === "author" && a.outputFile === path || c.self && a.selfTests?.some((r) => r.file === path && r.hash === c.hash))) || git(tree.cwd, "ls-files", "--cached", "--", path) || git(tree.cwd, "diff", "--cached", "--name-only", "--", path))
      throw Error("Protected retired test: " + path);
    return [{ path, body }];
  });
}
const sha = (body) => body ? digest(body) : null;
function recoverPublication(tree, t) {
  if (!t.space || t.integrated || t.space.root !== tree.cwd) return false;
  const dir = rootFor(t.space), journal = join(dir, "publish.json");
  if (!existsSync(journal)) return false;
  taskCwd(tree, t);
  const log = JSON.parse(readFileSync(journal, "utf8"));
  const fail = () => {
    throw Error("Publication changed externally. Preserve journal for manual inspection.");
  };
  if (log.id !== t.id || log.base !== t.space.base || !Array.isArray(log.entries)) return fail();
  const changes = gitProvider.diff(t.space);
  const actions = log.entries.map((p) => {
    const target = join(tree.cwd, p.path);
    if (!/^(before|retired)-[0-9]+$/.test(p.backup) || !publicFile(p.path) || !safePath(tree.cwd, p.path) || git(tree.cwd, "diff", "--cached", "--name-only", "--", p.path)) return fail();
    const backup = join(dir, p.backup);
    const old = bytes(dir, p.backup);
    if (old && sha(old) !== p.before) return fail();
    if (p.after !== null) {
      if (!changes.includes(p.path) || sha(bytes(t.space.cwd, p.path)) !== p.after || sha(bytes(join(dir, "snapshot"), p.path)) !== p.before) return fail();
    } else if (tree.data.team?.managed?.[p.path] !== p.before || !p.before) return fail();
    const current = sha(bytes(tree.cwd, p.path));
    if (current === p.before) return () => {
    };
    if (current !== null && (current !== p.after || lstatSync(target).ino !== p.ino) || p.before && !old) return fail();
    return () => {
      if (sha(bytes(tree.cwd, p.path)) !== current) return fail();
      if (current !== null) {
        if (lstatSync(target).ino !== p.ino) return fail();
        unlinkSync(target);
      }
      if (old) linkSync(backup, target);
    };
  });
  for (const restore of actions.reverse()) restore();
  renameSync(journal, join(dir, "rolled-back.json"));
  t.status = "failed";
  t.error = "Interrupted publication rolled back. Fresh verification required.";
  t.verdict = "BLOCKED";
  return true;
}
function integrate(tree, t, at = Date.now(), dataGate) {
  if (!t.space || (t.role !== "acceptance" ? !dataGate?.() : t.verdict !== "VERIFIED") || t.report?.verdict !== "PASS" || !tree.data.team)
    throw new Error("Independent review required");
  if (t.integrated) return t.integrated.paths;
  const team = tree.data.team, w = t.space, root = tree.cwd, dir = rootFor(w);
  const names = gitProvider.diff(w);
  const managed = team.managed ??= {};
  const plans = names.map((path, i) => {
    const original = bytes(join(dir, "snapshot"), path);
    const actual = bytes(root, path), proposed = bytes(w.cwd, path);
    if (original ? !actual?.equals(original) : actual) throw new Error("Integration base advanced: " + path);
    if ((!actual || !Object.hasOwn(managed, path) || managed[path] !== digest(actual)) && git(root, "status", "--porcelain=v1", "--untracked-files=all", "--ignored", "--", path).length)
      throw new Error("Protected user changes: " + path);
    if (git(root, "diff", "--cached", "--name-only", "-z", "--", path).length) throw new Error("Protected index: " + path);
    const target = join(root, path);
    const mode = actual ? lstatSync(target).mode & 511 : 420;
    return { path, original, proposed, target, mode, backup: join(dir, "before-" + i), stage: join(dir, "next-" + i) };
  });
  const retired = retiring(tree, t).map(({ path, body }, i) => ({ path, body, target: join(root, path), backup: join(dir, "retired-" + i) }));
  const journal = join(dir, "publish.json");
  const entries = plans.map((p, i) => {
    writeFileSync(p.stage, p.proposed, { flag: "wx", mode: p.mode });
    return { path: p.path, before: sha(p.original), after: digest(p.proposed), backup: "before-" + i, ino: lstatSync(p.stage).ino };
  });
  retired.forEach((p, i) => entries.push({ path: p.path, before: digest(p.body), after: null, backup: "retired-" + i }));
  writeFileSync(journal, JSON.stringify({ id: t.id, base: w.base, entries }), { flag: "wx", mode: 384, flush: true });
  const moved = [];
  const touched = [];
  try {
    for (const p of plans) {
      if (!safePath(root, p.path)) throw new Error("Unsafe integration target");
      mkdirSync(dirname(p.target), { recursive: true });
      if (existsSync(p.backup) || sha(bytes(root, p.path)) !== sha(p.original)) throw Error("Publication target changed");
      if (p.original) {
        renameSync(p.target, p.backup);
        touched.push(p);
        if (!readFileSync(p.backup).equals(p.original)) throw new Error("Integration target changed");
      } else touched.push(p);
      linkSync(p.stage, p.target);
    }
    for (const p of retired) {
      if (names.includes(p.path) || existsSync(p.backup)) throw Error("Retirement collision");
      renameSync(p.target, p.backup);
      moved.push(p);
      if (!readFileSync(p.backup).equals(p.body)) throw Error("Retired file changed");
    }
    for (const p of plans) try {
      unlinkSync(p.stage);
    } catch {
    }
  } catch (error) {
    for (const p of moved.reverse()) if (!existsSync(p.target)) renameSync(p.backup, p.target);
    for (const p of touched.reverse()) {
      const staged = lstatSync(p.stage, { throwIfNoEntry: false });
      if (staged && staged.ino === lstatSync(p.target, { throwIfNoEntry: false })?.ino) unlinkSync(p.target);
      if (existsSync(p.backup) && !existsSync(p.target)) renameSync(p.backup, p.target);
    }
    throw error;
  }
  for (const p of plans) Object.defineProperty(managed, p.path, { value: digest(p.proposed), enumerable: true, configurable: true });
  for (const p of retired) delete managed[p.path];
  team.published = Object.keys(managed);
  t.integrated = { at, paths: names };
  return names;
}
function provision(tree, t) {
  if (t.space) {
    taskCwd(tree, t);
    return;
  }
  const goal = tree.data.goals?.find((g) => g.id === t.goalId);
  if (!goal?.teamId || !(goal.isolated ?? tree.data.tasks.some((p) => p.goalId === goal.id && p.space))) return;
  if (!tree.data.team) throw new Error("Missing isolated team");
  if (t.reuseTaskId) throw new Error("Named session reuse requires its original workspace");
  if (t.sessionId) throw new Error("Cannot move an existing shared session");
  const omit = new Set(retiring(tree, t).map((p) => p.path));
  const w = gitProvider.create(tree.cwd, tree.data.team.published?.filter((p) => !omit.has(p)));
  try {
    if (t.role !== "acceptance") {
      const upstream = tree.data.tasks.filter((p) => p.space && p.status === "completed" && (t.businessReview ? p.goalId === t.goalId && p.revision === t.revision && !p.retriedBy && p.role !== "acceptance" : t.plannedDependencies?.includes(p.id) || t.repairOf === p.id));
      if (upstream.length) {
        for (const p of upstream) gitProvider.merge(w, p.space, p.writeScopes);
        t.space = gitProvider.fork(w);
        gitProvider.discard(w);
        t.freshSession = true;
        return;
      }
    }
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
  integrate,
  provision,
  publicFile,
  put,
  recoverPublication,
  sharedProvider,
  taskCwd
};
