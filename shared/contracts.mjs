// Generated from src/shared by npm run build.
const HOST_BASE = "/dsh-pstack";
const API_BASE = "/api" + HOST_BASE;
const isWorkerMode = (mode) => mode === "lite" || mode === "standard";
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const SESSION_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const isSessionId = (id) => typeof id === "string" && SESSION_ID.test(id);
function isTaskModeRequest(body) {
  return isRecord(body) && isSessionId(body.session) && typeof body.enabled === "boolean";
}
function isTaskModeResponse(body) {
  return isRecord(body) && body.ok === true && isSessionId(body.session) && typeof body.taskMode === "boolean";
}
function errorMessage(error) {
  return String(isRecord(error) ? error.message ?? error : error);
}
class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
  status;
}
const stageDefaults = Object.freeze({
  executionTokens: 0,
  acceptanceRounds: 20,
  modelCalls: 64,
  toolCalls: 160,
  failures: 2,
  revisions: 2
});
export {
  API_BASE,
  HOST_BASE,
  RequestError,
  SESSION_ID,
  errorMessage,
  isRecord,
  isSessionId,
  isTaskModeRequest,
  isTaskModeResponse,
  isWorkerMode,
  stageDefaults
};
