// Generated from src/host by npm run build.
const inputCodes = /* @__PURE__ */ new Set(["DUPLICATE_AGENT_NAME", "INVALID_AGENT_NAME", "INVALID_ARGS"]);
const isDelegationInputError = (failure) => inputCodes.has(failure?.info?.code ?? "");
function delegationErrorMessage(failure) {
  const message = failure?.message ?? "Native delegation returned no result";
  const code = failure?.info?.code;
  return typeof code === "string" && !message.startsWith(`[${code}]`) ? `[${code}] ${message}` : message;
}
export {
  delegationErrorMessage,
  isDelegationInputError
};
