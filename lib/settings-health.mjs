// Generated from src/host by npm run build.
import { routeDisabled } from "../shared/models.mjs";
import { checkCli } from "./cli-health.mjs";
async function checkSettingsHealth(ctx, settings, { timeoutMs = 15e3, signal } = {}) {
  const selected = /* @__PURE__ */ new Map();
  const skipped = /* @__PURE__ */ new Set();
  const collect = (value, effort = "") => {
    for (const part of String(value ?? "").split(",")) {
      const [route, inline] = part.trim().split("@");
      if (!route || route === "inherit") continue;
      if (routeDisabled(settings, route)) {
        skipped.add(route);
        continue;
      }
      const efforts = selected.get(route) ?? /* @__PURE__ */ new Set();
      selected.set(route, efforts.add(inline || effort));
    }
  };
  for (const [role, value] of Object.entries(settings.models ?? {})) collect(value, settings.efforts?.[role]);
  for (const value of Object.values(settings.additionalModels ?? {})) collect(value);
  for (const value of Object.values(settings.pools ?? {})) collect(value);
  if (settings.verificationModel) collect(settings.verificationModel);
  if (settings.verificationCli) collect(`cli:${settings.verificationCli}`);
  if (selected.size > 64) throw new Error("Too many selected routes");
  const checked = await Promise.all([...selected].map(async ([route, efforts]) => {
    const controller = new AbortController();
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let timer;
    const probe = async () => {
      combined.throwIfAborted();
      if (route.startsWith("cli:")) {
        const cli = await checkCli(settings, route.slice(4), { signal: combined, timeoutMs: Math.min(timeoutMs, 5e3) });
        return cli.available;
      }
      const cut = route.indexOf("/");
      if (cut < 1 || cut === route.length - 1) return false;
      const llm = ctx.get("llm");
      if (!llm?.resolveCallConfig || !llm?.stream) return false;
      const provider = route.slice(0, cut), model = route.slice(cut + 1);
      for (const effort2 of efforts) {
        combined.throwIfAborted();
        await llm.resolveCallConfig({ provider, model, ...effort2 ? { reasoningEffort: effort2 } : {} }, combined);
      }
      combined.throwIfAborted();
      const effort = efforts.values().next().value;
      for await (const chunk of llm.stream({
        provider,
        model,
        ...effort ? { reasoningEffort: effort } : {},
        maxTokens: 128,
        messages: [{ role: "user", content: [{ type: "text", text: "Reply OK." }] }],
        signal: combined
      })) {
        if (chunk.type === "finish") return ["stop", "max-tokens"].includes(chunk.reason?.kind ?? "");
      }
      return false;
    };
    try {
      const available = await Promise.race([probe(), new Promise((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(false);
        }, timeoutMs);
      })]);
      return { route, available };
    } catch {
      return { route, available: false };
    } finally {
      clearTimeout(timer);
    }
  }));
  const unavailable = checked.filter((item) => !item.available).map((item) => item.route);
  const message = unavailable.length ? `${unavailable.join("、")} 不可用` : selected.size ? "都可用" : "没有可检查的模型";
  return {
    available: unavailable.length === 0,
    unavailable,
    message: skipped.size ? `${message}，已跳过禁用渠道的 ${skipped.size} 个模型或 CLI` : message
  };
}
export {
  checkSettingsHealth
};
