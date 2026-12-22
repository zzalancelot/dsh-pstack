// Generated from src/host by npm run build.
import { createHash } from "node:crypto";
import { normalizeConfig } from "./settings.mjs";
import { RequestError, isRecord } from "../shared/contracts.mjs";
function ordered(value) {
  return isRecord(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])])) : value;
}
function configRevision(config) {
  return createHash("sha256").update(JSON.stringify(ordered(config ?? {}))).digest("hex");
}
function readConfiguration(ctx, settings) {
  const entry = ctx.fiber.entry;
  const row = ctx.get("configEditor")?.configuration?.().find((row2) => row2.entry === entry);
  const raw = entry.options ? entry.options.config ?? {} : row ? { ...row.inherited, ...row.override } : settings;
  return { raw, revision: configRevision(raw), config: normalizeConfig({
    ...raw,
    aliases: Array.isArray(raw.aliases) ? raw.aliases.join(",") : raw.aliases
  }) };
}
async function saveConfiguration(editor, entry, revision, patch) {
  let saved;
  await editor.edit(entry, (current) => {
    if (configRevision(current) !== revision) {
      throw new RequestError(409, "设置已被其他页面或进程修改。草稿已保留，请重新读取后再保存。");
    }
    saved = { ...current, ...patch };
    for (const key of ["models", "efforts", "pools", "cliModels", "cliPaths", "stageLimits"]) {
      const changes = patch[key];
      if (changes) {
        if (!isRecord(changes)) throw new RequestError(400, "Invalid settings group: " + key);
        const prior = current[key];
        saved[key] = { ...isRecord(prior) ? prior : {}, ...changes };
      }
    }
    return saved;
  });
  return { revision: configRevision(saved) };
}
export {
  configRevision,
  readConfiguration,
  saveConfiguration
};
