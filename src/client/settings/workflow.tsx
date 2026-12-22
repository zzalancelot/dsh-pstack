import { supportsCliModel, routeDisabled } from '../../shared/models.mjs'
import { React, h } from '../host'
import { S } from '../styles'
import type { Editable } from './types'
import type { Inventory } from './cli'

export function independentReview({
  draft,
  setDraft,
  inventory,
  nativeRoutes,
}: Editable & { inventory: Inventory; nativeRoutes: string[] }) {
  const { allClis, candidates } = inventory
  const routeOptions = nativeRoutes.map((route) => (
    <option key={route} value={route}>
      {route}
    </option>
  ))

  return [
    <div style={S.divider} />,
    <div style={S.sectionTitle}>独立评审</div>,
    <div className="pstack-setting-label" style={S.name}>
      评审模型或 CLI
    </div>,
    <select
      style={{ ...S.field, ...S.wide }}
      aria-label="评审模型或 CLI"
      value={draft.verificationModel || draft.verificationCli || ''}
      onChange={(event) => {
        const value = event.target.value
        const native = nativeRoutes.includes(value)
        setDraft({ ...draft, verificationCli: native ? '' : value, verificationModel: native ? value : '' })
      }}
    >
      {[
        <option key="" value="">
          不启用
        </option>,
        <optgroup key="native" label="已配置模型">
          {routeOptions}
        </optgroup>,
        ...(draft.verificationModel && !nativeRoutes.includes(draft.verificationModel)
          ? [
              <option key="missing" value={draft.verificationModel} disabled={true}>
                {draft.verificationModel + (routeDisabled(draft, draft.verificationModel) ? '（渠道已禁用）' : '（不可用）')}
              </option>,
            ]
          : []),
        ...allClis.map((cli) => (
          <option
            key={cli.id}
            value={cli.id}
            disabled={!cli.available || !cli.reviewSupported}
          >{`${cli.id}（${cli.disabled ? '已禁用' : cli.checking ? '检查中' : !cli.available ? (cli.checked ? '不可用' : '待检查') : cli.reviewSupported ? '只读独立评审' : '暂不支持独立评审'}）`}</option>
        )),
        ...(draft.verificationCli && !candidates.has(draft.verificationCli)
          ? [
              <option
                key={draft.verificationCli}
                value={draft.verificationCli}
                disabled={true}
              >{`${draft.verificationCli}（不可用）`}</option>,
            ]
          : []),
      ]}
    </select>,

    draft.verificationCli && supportsCliModel(draft.verificationCli) && (
      <div style={S.intro}>{`评审模型 · ${inventory.modelHint(draft.verificationCli)}，可在「CLI 配置」中指定。`}</div>
    ),
    draft.verificationModel && (
      <div style={S.intro}>将任务范围和变更证据发送给所选模型单独评审。模型无法调用工具或运行测试。</div>
    ),
    <div className="pstack-setting-label" style={S.name}>
      评审超时（秒）
    </div>,
    <input
      type="number"
      min={30}
      max={1800}
      step={30}
      aria-label="评审超时秒数"
      style={{ ...S.field, ...S.wide }}
      value={draft.verificationTimeoutSeconds ?? 600}
      onChange={(event) => setDraft({ ...draft, verificationTimeoutSeconds: Number(event.target.value) })}
    />,
  ]
}
export function collaborationSettings({ draft, setDraft }: Editable) {
  return [
    <div style={S.divider} />,
    <div style={S.sectionTitle}>多 Agent 协作</div>,
    <label
      title="同步到 DSH 宿主设置，对所有会话生效。关闭后停止自动同步，不撤销已保存的授权。"
      style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 8 }}
    >
      <input
        type="checkbox"
        aria-label="自动授权子模型"
        checked={draft.autoAuthorizeModels !== false}
        onChange={(event) => setDraft({ ...draft, autoAuthorizeModels: event.target.checked })}
      />
      自动开启子代理选模并授权配置模型<span style={S.muted}>对所有会话生效</span>
    </label>,
    <div className="pstack-setting-label" style={S.name}>
      新会话默认模式
    </div>,
    <select
      style={{ ...S.field, ...S.wide }}
      aria-label="新会话默认模式"
      value={draft.defaultTaskMode ?? 'standard'}
      onChange={(event) => setDraft({ ...draft, defaultTaskMode: event.target.value })}
    >
      <option value="standard">Standard（默认）</option>
      <option value="full">Full 多会话任务模式</option>
    </select>,
    h(
      'details',
      { style: { gridColumn: '1 / -1' } },
      <summary style={{ cursor: 'pointer' }}>Full 阶段预算与止损</summary>,
      <p style={S.muted}>
        执行 Token 含缓存。验收按模型回复计轮，同一回复中的并行工具只算一轮。0 表示不限，修订次数为 0
        表示不允许修订。
      </p>,
      ...(
        [
          ['executionTokens', '执行 Token', 1000000000],
          ['acceptanceRounds', 'L2 / L3 验收轮数上限', 1000],
          ['modelCalls', '执行阶段模型请求次数', 10000],
          ['toolCalls', '工具调用次数', 100000],
          ['failures', '同一工具或能力连续失败次数', 100],
          ['revisions', '验收报告修订次数', 10],
        ] as const
      ).map(([key, label, max]) => (
        <label key={key} style={{ display: 'flex', justifyContent: 'space-between', margin: '6px 0' }}>
          {label}
          <input
            type="number"
            min={0}
            max={max}
            step={1}
            style={{ ...S.field, width: 110 }}
            value={draft.stageLimits?.[key] ?? 0}
            onChange={(event) =>
              setDraft({ ...draft, stageLimits: { ...draft.stageLimits, [key]: Number(event.target.value) } })
            }
          />
        </label>
      )),
    ),
    <div className="pstack-setting-label" style={S.name}>
      Full 子会话权限
    </div>,
    <select
      style={{ ...S.field, ...S.wide }}
      aria-label="Full 子会话权限"
      value={draft.workerPermissions ?? 'inherit'}
      onChange={(event) => setDraft({ ...draft, workerPermissions: event.target.value })}
    >
      <option value="inherit">继承父会话权限上限（默认）</option>
      <option value="strict">严格隔离（只读调研仅用内置检查）</option>
      <option value="ask">按任务申请隔离命令权限</option>
    </select>,
    <div style={{ ...S.muted, gridColumn: '1 / -1' }}>
      新任务生效。所有模式均保留宿主审批、只读限制和写入范围。授权不开放原始 Shell 或系统提权。
    </div>,
    <div className="pstack-setting-label" style={S.name}>
      并行工作会话上限
    </div>,
    h(
      'select',
      {
        style: { ...S.field, ...S.wide },
        'aria-label': '并行工作会话上限',
        value: draft.taskConcurrency,
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
          setDraft({ ...draft, taskConcurrency: Number(event.target.value) }),
      },
      <option value={0}>不限（默认）</option>,
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((count) => <option key={count} value={count}>{`${count} 个`}</option>),
    ),
    <div className="pstack-setting-label" style={S.name}>
      每阶段人数上限
    </div>,
    h(
      'select',
      {
        style: { ...S.field, ...S.wide },
        'aria-label': '每阶段人数上限',
        value: draft.discussionAgents,
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
          setDraft({ ...draft, discussionAgents: Number(event.target.value) }),
      },
      ...[1, 2, 3, 4, 5].map((count) => (
        <option key={count} value={count}>{`${count} 个${count === 3 ? '（默认）' : ''}`}</option>
      )),
    ),
    <label style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 8 }}>
      <input
        type="checkbox"
        aria-label="选定方案后继续"
        checked={draft.humanConfirmation}
        onChange={(event) => setDraft({ ...draft, humanConfirmation: event.target.checked })}
      />
      选定方案后继续
    </label>,
    <div className="pstack-setting-label" style={S.name}>
      <span style={S.muted}>启用方式</span>
    </div>,
    <select
      style={{ ...S.field, ...S.wide }}
      aria-label="启用方式"
      value={draft.collaboration ?? 'gated'}
      onChange={(event) => setDraft({ ...draft, collaboration: event.target.value })}
    >
      {[
        <option key="gated" value="gated">
          /pstack 后持续启用
        </option>,
        <option key="per-task" value="per-task">
          仅当前任务
        </option>,
        <option key="always" value="always">
          始终启用
        </option>,
      ]}
    </select>,
  ]
}
