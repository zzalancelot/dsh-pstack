// Generated from src/host by npm run build.
const scopeBoundary = "文件超出当前会话分配的模块范围。";
const writers = /* @__PURE__ */ new Set(["write", "edit", "write_file", "edit_file"]);
const fileWriter = (name) => writers.has(name) || name === "apply_patch";
const shellWriter = (name) => name === "bash" || name === "shell";
export {
  fileWriter,
  scopeBoundary,
  shellWriter,
  writers
};
