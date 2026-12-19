// Generated from src/host by npm run build.
import { delimiter, dirname } from "node:path";
function reviewSandboxArguments(scratch) {
  return [
    "--sandbox",
    "workspace-write",
    "-c",
    'approval_policy="never"',
    "-c",
    "sandbox_workspace_write.writable_roots=[]",
    "-c",
    "sandbox_workspace_write.network_access=false",
    "-c",
    "sandbox_workspace_write.exclude_tmpdir_env_var=true",
    "-c",
    "sandbox_workspace_write.exclude_slash_tmp=true",
    "-C",
    scratch
  ];
}
function withRuntimeOnPath(environment, key) {
  const current = environment[key] ?? "";
  const runtime = dirname(process.execPath);
  if (current.split(delimiter).includes(runtime)) return current;
  return [runtime, current].filter(Boolean).join(delimiter);
}
const reviewEnvironment = (scratch) => {
  const environment = { ...process.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch };
  const key = Object.keys(environment).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  environment[key] = withRuntimeOnPath(environment, key);
  return environment;
};
export {
  reviewEnvironment,
  reviewSandboxArguments
};
