import { DEFAULTS, DETECTED, LOCAL_CLIS, ROLES, POOLS } from './settings.mjs'
import { hostModule } from './host-module.mjs'
import { scanLocalClis } from './detect-models.mjs'

interface Field {
  default(value: string | number | boolean | string[]): Field
  description(label: string): Field
  min(value: number): Field
  max(value: number): Field
}
interface SchemaFactory {
  array(field: Field): Field
  object(fields: Record<string, Field>): Field
  boolean(): Field
  number(): Field
  string(): Field
  const(value: string): Field
  union(fields: Field[]): Field
}
function isFactory(value: unknown): value is SchemaFactory {
  return (typeof value === 'function' || typeof value === 'object') && value !== null &&
    ['array','object','boolean','number','string','const','union'].every(key => typeof Reflect.get(value, key) === 'function')
}

/**
 * Load the host's schemastery so the settings form is a native Config graph.
 * Packages shipped with dsh resolve from the installation, not from this
 * package, so the specifier is resolved from there rather than imported bare.
 * @returns the schema factory, or undefined when the host cannot supply it.
 */
async function loadSchema() {
  const entry = hostModule('@deepseek-ai/schemastery')
  if (!entry) return undefined
  const module = await import(entry).catch(() => undefined)
  if (!module) return undefined
  const factory: unknown = module.default ?? module
  return isFactory(factory) ? factory : undefined
}

const schema = await loadSchema()

/**
 * Plugin settings, rendered by the plugin settings page.
 * Every field changes what the provider serves; none is decorative.
 */
export const Config = schema === undefined
  ? undefined
  : schema.object({
    disabledClis: schema.array(schema.string()).default(DEFAULTS.disabledClis)
      .description('pStack 禁用的本地 CLI ID。保留可执行文件路径和已有绑定。'),
    disabledProviders: schema.array(schema.string()).default(DEFAULTS.disabledProviders)
      .description('pStack 禁用的渠道 ID。保留模型绑定，不修改 DSH 全局设置。'),
    autoAuthorizeModels: schema.boolean().default(DEFAULTS.autoAuthorizeModels)
      .description('自动开启宿主子代理选模，并将本插件配置的原生模型加入宿主授权列表；保留已有模型，影响宿主所有会话。关闭后不再自动同步。'),
    aliases: schema
      .string()
      .default(DEFAULTS.aliases)
      .description('备用指令名，逗号分隔，与 /pstack 等价。默认留空：只保留 /pstack。'),
    autoInvoke: schema
      .boolean()
      .default(DEFAULTS.autoInvoke)
      .description('允许模型自动触发该模式。开启后 /pstack 的说明会进入每轮模型 catalog，占用上下文。'),
    decisionLog: schema
      .string()
      .default(DEFAULTS.decisionLog)
      .description('决策日志路径。长任务与无人值守运行时，模式按这个路径写 decisions.tsv。'),
    collaboration: schema
      .union([schema.const('gated'), schema.const('always'), schema.const('per-task')])
      .default(DEFAULTS.collaboration)
      .description('多模型协作什么时候启用。gated：本次会话里声明过 /pstack 之后一直有效；per-task：只对声明它的那次任务有效，任务结束即回到普通行为；always：随时可协作。'),
    exitCompactMinTokens: schema.number().min(0).default(DEFAULTS.exitCompactMinTokens)
      .description('退出模式时触发原生压缩的历史 Token 门槛，不计系统提示。默认 8000；短对话不付摘要成本。'),
    humanConfirmation: schema.boolean().default(DEFAULTS.humanConfirmation).description('讨论结果由用户二次确认；在各方案底部显示选择按钮。'),
    workerPermissions: schema.union(['strict','inherit','ask'].map(v => schema.const(v))).default(DEFAULTS.workerPermissions).description('Full 子会话权限策略'),
    teamRiskReview: schema.boolean().default(false).description('负责人模式中允许显式可信低风险数据验收'),
    teamDeliveryMode: schema.union([schema.const('legacy'),schema.const('owner')]).default('legacy').description('Standard Git 业务交付由负责人自主安排测试和实现'),
    teamATDD: schema.boolean().default(false).description('业务条件无现成测试时独立编写与审核 Node 验收测试'),
    teamBusiness: schema.boolean().default(false).description('Git 常驻团队强制业务回归'),
    teamSpeculation: schema.number().min(0).max(2).default(0).description('独立工作区可逆文本候选总数，0 关闭'),
    teamWorkspace: schema.union([schema.const('shared'), schema.const('git')]).default('shared').description('常驻团队工作目录，git 为实验性独立工作区'),
    teamGovernance: schema.boolean().default(false).description('限制 Full 子会话模型步骤、写入与检查并发'),
    teamModels: schema.number().min(1).max(16).default(4),
    teamWriters: schema.number().min(1).max(8).default(3),
    teamChecks: schema.number().min(1).max(8).default(2),
    teamElastic: schema.boolean().default(false).description('实验性弹性成员池，仅限常驻 Standard'),
    teamMinWorkers: schema.number().min(0).max(1).default(0),
    teamMaxWorkers: schema.number().min(1).max(8).default(8),
    teamIdleSeconds: schema.number().min(1).max(3600).default(300),
    persistentTeam: schema.union([schema.const('off'), schema.const('lite'), schema.const('standard')]).default('off').description('Full 常驻团队，standard 工程任务逐单申请升级'),
    defaultTaskMode: schema.union([schema.const('standard'), schema.const('full')]).default(DEFAULTS.defaultTaskMode).description('新会话默认模式 standard 或 full'),
    stageLimits: schema.object(Object.fromEntries(Object.entries(DEFAULTS.stageLimits)
      .map(([name, value]) => [name, schema.number().min(0).default(value)]))).description('Full 阶段预算与止损，0 表示不限'),
    taskConcurrency: schema.number().min(0).max(8).default(DEFAULTS.taskConcurrency).description('多会话默认不限并发（0），可指定 1–8。'),
    discussionAgents: schema.number().min(1).max(5).default(DEFAULTS.discussionAgents).description('每阶段参与 Agent 的人数上限，整数 1–5，默认 3；工作阶段默认使用上限，独立评审阶段默认 1。'),
    efforts: schema
      .object(
        Object.fromEntries(
          ROLES.map(({ key, label }) => [key, schema.string().default('').description(`${label} 的推理等级；留空跟随模型默认`)]),
        ),
      )
      .description('每个角色的推理等级。可选值来自模型的适配器；留空表示不指定。'),
    pools: schema
      .object(
        Object.fromEntries(
          POOLS.map((pool) => [
            pool.key,
            schema.string().default('').description(`${pool.label}档模型池，逗号分隔。${pool.hint}`),
          ]),
        ),
      )
      .description('多模型任务的模型池。角色只指定单个模型，需要多个模型的任务从这三档里取。'),
    extraClis: schema
      .string()
      .default(DEFAULTS.extraClis)
      .description('额外添加的本地 CLI，每行 `id=/绝对路径`。扫描到的和 ACP 配置里的不用写进来。'),
    cliModels: schema.object({
      codex: schema.string().default('').description('Codex 模型 ID，留空沿用 CLI 默认值。'),
      cursor: schema.string().default('').description('Cursor 模型 ID，留空沿用 CLI 默认值。'),
    }).description('本地 CLI 指定模型'),
    cliPaths: schema
      .object(
        Object.fromEntries(
          [...new Set([...LOCAL_CLIS, ...scanLocalClis()].map(cli => cli.id))].map(id => [id, schema.string().default('').description(`${id} 的可执行文件路径；留空使用扫描或 ACP 路径`)]),
        ),
      )
      .description('本地 CLI（ACP 后端）的路径修正。填了就以它为准，用来补 PATH 里找不到的 codex / kimi。'),
    verificationModel: schema.string().default(DEFAULTS.verificationModel).description('独立评审使用的 DSH 模型，格式为 provider/model。与评审 CLI 二选一。'),
    verificationCli: schema
      .string()
      .default(DEFAULTS.verificationCli)
      .description('独立评审 CLI。支持 codex 和 cursor，会运行只读评审并核对证据。留空不启用独立 CLI 验证，进程独立不代表厂商一定不同。'),
    verificationReuse: schema.union([schema.const('reuse'), schema.const('off')]).default(DEFAULTS.verificationReuse).description('Reuse identical fingerprint-bound reviews with explicit degradation; off always runs a fresh reviewer.'),
    verificationMaxCommands: schema.number().min(1).max(100).default(DEFAULTS.verificationMaxCommands).description('Maximum commands the independent reviewer may run; at least 1 so a zero-budget rubber stamp is impossible.'),
    verificationEvidenceCharacters: schema.number().min(1).max(240000).default(DEFAULTS.verificationEvidenceCharacters).description('Hard character budget for local reviewer evidence.'),
    verificationTimeoutSeconds: schema.number().min(30).max(1800).default(DEFAULTS.verificationTimeoutSeconds).description('独立评审超时秒数，整数 30–1800，默认 600。超时保留诊断并保持未验证。'),
    // Only active keys were exposed by the old Object.fromEntries call.
    // Legacy keys stay in normalization and are preserved on write.
    models: schema
      .object(
        Object.fromEntries(
          ROLES.map(({ key, label, shape }) => [
            key,
            schema.string().default('inherit')
              .description(`${label}。${shape === 'list' ? '可逗号分隔多条路由。' : '只允许一条路由。'}可选：inherit 或 provider/model。`),
          ]),
        ),
      )
      .description(
        DETECTED.routes.length === 0
          ? '这台机器上没有检测到模型路由，全部继承父会话。'
          : `检测到的模型路由：${DETECTED.routes.join('、')}。已配置的密钥：${DETECTED.keys.join('、') || '(无)'}。每个角色选一个，inherit 表示跟随父会话。`,
      ),
    verificationBar: schema
      .union([schema.const('standard'), schema.const('strict')])
      .default(DEFAULTS.verificationBar)
      .description('验证门槛。strict 要求每次声明完成前贴出命令输出，没有输出一律按未验证上报。'),
  })
