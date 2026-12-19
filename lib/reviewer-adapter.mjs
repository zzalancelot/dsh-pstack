// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
import { join } from "node:path";
import { homedir } from "node:os";
import { reviewSandboxArguments } from "./review-sandbox.mjs";
const SUPPORTED_REVIEWERS = ["codex", "cursor"];
const supportsIndependentReview = (id) => SUPPORTED_REVIEWERS.includes(id);
function cursorConfigDir() {
  const dir = process.env.CURSOR_CONFIG_DIR;
  if (dir?.trim()) return dir;
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg?.trim() ? join(xdg, "cursor") : join(homedir(), ".cursor");
}
function reviewerConfigurationPath(name) {
  if (name === "codex") return join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml");
  if (name === "cursor") return join(cursorConfigDir(), "cli-config.json");
  return "";
}
function buildReviewerInvocation(name, { scratch, schemaPath, outputPath, sourceRoot }) {
  if (name === "codex") {
    return {
      args: [
        "exec",
        ...reviewSandboxArguments(scratch),
        "--json",
        "--ephemeral",
        "--skip-git-repo-check",
        "--color",
        "never",
        "--output-schema",
        schemaPath,
        "--output-last-message",
        outputPath,
        "-"
      ],
      promptOverStdin: true,
      captureStdout: false
    };
  }
  if (name === "cursor") {
    return {
      // `--mode ask` is read-only by contract (no edits). `--sandbox enabled` and
      // `--trust` keep the run non-interactive without granting edit access, and
      // unlike --yolo/--force they do not auto-approve commands.
      args: ["-p", "--mode", "ask", "--sandbox", "enabled", "--trust", "--output-format", "json", "--workspace", sourceRoot],
      promptOverStdin: false,
      captureStdout: true
    };
  }
  return null;
}
const parseJson = (text) => {
  try {
    return JSON.parse(String(text ?? "").trim());
  } catch {
    return null;
  }
};
const isVerdict = (value) => value === "PASS" || value === "ISSUES" || value === "BLOCKED";
const isFinding = (finding) => isRecord(finding) && Object.keys(finding).length === 2 && typeof finding.title === "string" && typeof finding.evidence === "string";
const isValidReviewReport = (report) => isRecord(report) && Object.keys(report).length === 3 && isVerdict(report.verdict) && typeof report.summary === "string" && Array.isArray(report.findings) && report.findings.every(isFinding);
const isValidCursorReport = isValidReviewReport;
const isValidCodexReport = (report) => isRecord(report) && isVerdict(report.verdict) && typeof report.summary === "string" && Array.isArray(report.findings) && report.findings.every((finding) => isRecord(finding) && typeof finding.title === "string" && typeof finding.evidence === "string");
function parseCursorReport(stdout) {
  const envelope = parseJson(stdout);
  if (!isRecord(envelope)) return { report: null, valid: false };
  if (envelope.type !== "result" || envelope.subtype !== "success" || envelope.is_error !== false) return { report: null, valid: false };
  if (typeof envelope.result !== "string") return { report: null, valid: false };
  const report = parseJson(envelope.result);
  return isValidCursorReport(report) ? { report, valid: true } : { report, valid: false };
}
export {
  SUPPORTED_REVIEWERS,
  buildReviewerInvocation,
  isValidCodexReport,
  isValidCursorReport,
  isValidReviewReport,
  parseCursorReport,
  reviewerConfigurationPath,
  supportsIndependentReview
};
