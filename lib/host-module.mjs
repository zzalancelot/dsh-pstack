// Generated from src/host by npm run build.
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
function installAnchors() {
  const anchors = /* @__PURE__ */ new Set();
  const push = (path) => {
    if (typeof path === "string" && path !== "") anchors.add(path);
  };
  push(process.env.DSH_INSTALL_DIR);
  push(process.env.DSH_HOST_MODULE_ROOT);
  if ("resourcesPath" in process && typeof process.resourcesPath === "string") {
    push(join(process.resourcesPath, "app.asar", "dsh", "node_modules", "@deepseek-ai", "dsh"));
    push(join(process.resourcesPath, "app", "node_modules", "@deepseek-ai", "dsh"));
  }
  return [...anchors];
}
function hostModule(name) {
  const require2 = createRequire(import.meta.url);
  for (const anchor of installAnchors()) {
    try {
      return pathToFileURL(require2.resolve(name, { paths: [anchor] })).href;
    } catch {
    }
  }
  return void 0;
}
export {
  hostModule
};
