// Generated from src/host by npm run build.
import { readFile, stat } from "node:fs/promises";
import { isRecord } from "../shared/contracts.mjs";
import { validCliModel } from "../shared/models.mjs";
import { reviewerConfigurationPath } from "./reviewer-adapter.mjs";
async function configuredCliModel(cli) {
  const path = reviewerConfigurationPath(cli);
  if (!path) return "";
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > 1024 * 1024) return "";
    const text = await readFile(path, "utf8");
    let model;
    if (cli === "cursor") {
      const data = JSON.parse(text);
      if (isRecord(data)) model = isRecord(data.model) ? data.model.modelId : data.model;
    } else {
      for (const line of text.split(/\r?\n/)) {
        if (/^\s*\[/.test(line)) break;
        if (/^\s*#/.test(line)) continue;
        if (line.includes('"""') || line.includes("'''")) break;
        const match = /^\s*model\s*=\s*(["'])([^"']+)\1\s*(?:#.*)?$/.exec(line);
        if (match) {
          model = match[2];
          break;
        }
      }
    }
    return validCliModel(model) ? model : "";
  } catch {
    return "";
  }
}
function cliModelArgs(model) {
  if (!model) return [];
  if (!validCliModel(model)) throw new Error("CLI 模型 ID 无效。");
  return ["--model", model];
}
async function cliUsage(cli, requested) {
  return { cli, requested, configured: await configuredCliModel(cli), reported: "" };
}
function reportedModel(event) {
  if (!isRecord(event)) return "";
  const model = event.model ?? event.model_id ?? event.modelId;
  return validCliModel(model) ? model : "";
}
function cursorReportedModel(stdout) {
  if (!stdout) return "";
  try {
    const event = JSON.parse(stdout);
    return isRecord(event) && event.type === "result" && event.subtype === "success" && event.is_error === false ? reportedModel(event) : "";
  } catch {
    return "";
  }
}
export {
  cliModelArgs,
  cliUsage,
  configuredCliModel,
  cursorReportedModel,
  reportedModel
};
