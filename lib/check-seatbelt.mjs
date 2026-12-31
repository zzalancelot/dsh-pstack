// Generated from src/host by npm run build.
import { AsyncLocalStorage } from "node:async_hooks";
function networkPolicy(port) {
  if (port !== false && (!Number.isInteger(port) || port < 1 || port > 65535)) throw Error("Invalid loopback port");
  return "(deny network*)" + (port ? '(allow network-outbound (remote ip "localhost:' + port + '"))' : "");
}
const active = new AsyncLocalStorage();
const bindings = /* @__PURE__ */ new WeakMap();
function composeSeatbelt(argv, scope) {
  const [binary, flag, profile, separator, shell, option, command] = argv;
  if (argv.length !== 7 || binary !== "sandbox-exec" && binary !== "/usr/bin/sandbox-exec" || flag !== "-p" || !profile || separator !== "--" || shell !== "bash" || option !== "-c" || command !== scope.command) return argv;
  const shape = profile.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  if (!/^\(version 1\) \(allow default\) \(deny file-write\*\) \(allow file-write\* \(literal ""\)\)(?: \(allow file-write\*(?: \(subpath ""\))+\))?$/.test(shape))
    return argv;
  const exceptions = '(literal "/dev/null")' + (scope.scratch ? " (subpath " + JSON.stringify(scope.scratch) + ")" : "");
  const writes = "(deny file-write* (require-not (require-any " + exceptions + ")))";
  const local = networkPolicy(scope.loopback);
  return [binary, flag, profile + " " + writes + (scope.reads ?? "") + local, separator, shell, option, scope.inner];
}
function trialReads(cwd, parent = process.env.PSTACK_TRIAL_PARENT) {
  if (!parent) return "";
  if (!parent.startsWith("/") || !cwd.startsWith(parent + "/")) throw Error("Unrecognized trial directory");
  const path = (p) => "(subpath " + JSON.stringify(p) + ")";
  return "(deny file-read-data (require-all " + path(parent) + " (require-not " + path(cwd) + ")) " + path(cwd + "/.pstack") + " " + path(cwd + "/.git") + ")";
}
async function withSeatbelt(provider, scope, run) {
  if (!provider?.confine || process.platform !== "darwin") return run();
  let binding = bindings.get(provider);
  if (!binding) {
    const original = provider.confine;
    const own = Object.getOwnPropertyDescriptor(provider, "confine");
    const confine = async function(...args) {
      const prepared = await original.apply(this, args);
      const current = active.getStore();
      if (!current) return prepared;
      const argv = composeSeatbelt(prepared.argv, current);
      return argv === prepared.argv ? prepared : { ...prepared, argv };
    };
    if (!Reflect.set(provider, "confine", confine)) return run();
    binding = { count: 0, restore() {
      if (provider.confine !== confine) return;
      if (own) Object.defineProperty(provider, "confine", own);
      else Reflect.deleteProperty(provider, "confine");
    } };
    bindings.set(provider, binding);
  }
  binding.count++;
  try {
    return await active.run(scope, run);
  } finally {
    if (--binding.count === 0) {
      bindings.delete(provider);
      binding.restore();
    }
  }
}
export {
  composeSeatbelt,
  networkPolicy,
  trialReads,
  withSeatbelt
};
