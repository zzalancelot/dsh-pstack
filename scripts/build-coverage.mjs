#!/usr/bin/env node
// Generated from scripts/build-coverage.mts by npm run build:tools.
/**
 * Regenerates assets/references/coverage.md from assets/registry.json plus the
 * substitution table below.
 *
 * Coverage is the answer to "was this really ported". A file is `as-is` when it
 * contains no Cursor-specific primitive, `rewritten` when its instructions were
 * translated to DSH primitives, and `substitute` when a Cursor capability has no
 * equivalent here and the file names the DSH path that replaces it.
 *
 * Run after adding or rewriting a bundled file:
 *   node scripts/build-coverage.mjs
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const ASSETS = fileURLToPath(new URL('../assets/', import.meta.url));
const OUTPUT = join(ASSETS, 'references/coverage.md');
const NOTES = {
    'playbooks/bug-fix.md': ['rewritten', 'Steps rewritten for DSH: subagent briefs, runtime evidence, and the failing-repro-first commit order.'],
    'playbooks/feature.md': ['rewritten', 'Steps rewritten for DSH: shape first, then a four-item throughput checkpoint, then delegated implementation.'],
    'playbooks/refactoring.md': ['rewritten', 'Steps rewritten for DSH: pin, name the shape, subtract, migrate callers, prove equivalence.'],
    'playbooks/investigation.md': ['rewritten', 'Rewritten to require citations and a premise check; read-only by construction.'],
    'playbooks/prototype.md': ['rewritten', 'Rewritten for DSH: scratch directory, one switcher, observe with browser tools or a logged run.'],
    'playbooks/perf-issue.md': ['rewritten', 'Rewritten for DSH: baseline, vet the number, the seven mantras in order, re-measure with the same harness.'],
    'playbooks/hillclimb.md': ['rewritten', 'Rewritten for DSH: frozen harness, one hypothesis per iteration, decision log rows via references/decision-log.md.'],
    'playbooks/multi-phase-plan.md': ['rewritten', 'Rewritten for DSH: phase list with a check per phase, harness before work, re-plan at each boundary.'],
    'playbooks/autonomous-run.md': ['rewritten', 'Rewritten for DSH: exit predicate, schedule_create heartbeat, decision log, no relaxed predicate.'],
    'playbooks/opening-a-pr.md': ['rewritten', 'Rewritten for DSH: gh or origin, small landable commits, the six-heading body.'],
    'playbooks/autopilot-full.md': [
        'substitute',
        'Cursor cloud agents and an isolated verifier VM become `subagent` in a worktree; `/loop` becomes `schedule_create`. The one-owner-per-PR rule is kept.',
    ],
    'playbooks/autopilot-stack.md': [
        'as-is',
        'Inherits only the no-merge rule, so it needs no Cursor primitive of its own.',
    ],
    'playbooks/babysit.md': [
        'substitute',
        '`origin pr` becomes `gh pr` plus the forge check; the loop watcher is `schedule_create`.',
    ],
    'playbooks/eval.md': [
        'substitute',
        'Blinding rules are kept. Cursor transcript paths become the session log under the DSH home; the cross-vendor judge becomes `subagent` with a different provider.',
    ],
    'playbooks/shipping.md': [
        'substitute',
        'Cloud verifier lanes become `subagent` verifiers that never wrote the code. `git patch-id` verdict reuse is unchanged.',
    ],
    'playbooks/session-pickup.md': [
        'substitute',
        'Cursor transcript paths become the DSH session store; the resume note stays a file.',
    ],
    'playbooks/visual-parity.md': [
        'substitute',
        '`/loop` becomes `schedule_create`; `control-ui` becomes `browser_*`. The zero-pixel-diff bar is unchanged.',
    ],
    'playbooks/worktree-cleanup.md': [
        'as-is',
        'The safe-prune rules are git-only. Cursor chat references are dropped from the classification step.',
    ],
    'playbooks/authoring-a-skill.md': [
        'substitute',
        'Cursor `/create-skill` becomes this repository plus the `authoring-a-skill` playbook itself.',
    ],
    'skills/arena/SKILL.md': [
        'substitute',
        '`Task tool` becomes `subagent`, `~/.cursor/rules` becomes `references/models.md`, and the runner list is whoever `list_subagent_models` reports.',
    ],
    'skills/swarm/SKILL.md': [
        'substitute',
        '`subagent_type: generalPurpose` with `environment: cloud` becomes `subagent`, or `workflow` above three slices.',
    ],
    'skills/poteto-help/SKILL.md': [
        'substitute',
        'The menu of playbooks and skills is rewritten to this bundle; Cursor-only entries (`/deslop`, `control-cli`) are removed rather than advertised.',
    ],
    'skills/automate-me/SKILL.md': [
        'substitute',
        'Transcript mining reads the DSH session store instead of `~/.cursor`; the drafted `-mode` skill is written where the user stores skills.',
    ],
    'skills/recall/SKILL.md': [
        'substitute',
        'Chat history and the shared record come from DSH sessions, not `agent-transcripts`.',
    ],
    'skills/reflect/SKILL.md': [
        'substitute',
        'The skill-edit destination is the user or project skill root, not `~/.cursor/skills`.',
    ],
    'skills/setup-pstack/SKILL.md': [
        'substitute',
        'Model choices are written as a rule this bundle reads, not `~/.cursor/rules/pstack-models.mdc`.',
    ],
    'skills/show-me-your-work/SKILL.md': [
        'substitute',
        'The transcript audit reads the DSH session store. Columns, the append-only rule, and the cross-vendor review are unchanged.',
    ],
    'skills/how/SKILL.md': [
        'as-is',
        'One `subagent_type` mention; the rest is reading instructions.',
    ],
    'skills/no-comments/SKILL.md': [
        'as-is',
        'One spawn mention naming Comment Sicko, which ships at `assets/agents/comment-sicko.md`.',
    ],
    'skills/make-bot-ui/SKILL.md': [
        'as-is',
        'Tailscale and the webhook handoff are generic. No Cursor primitive is involved.',
    ],
    'skills/create-verification-skill/SKILL.md': ['rewritten', 'The generated skill lands in `.dsh/skills/`, and the driver is `browser_*` or `bash`.'],
    'skills/maintain-verification-skill/SKILL.md': ['rewritten', 'Looks for the verification skill under `.dsh/skills/`.'],
    'skills/statechart/SKILL.md': [
        'as-is',
        'Drives TLA+ TLC and Lean 4 through `bash`. The checker scripts ship under `skills/statechart/scripts/`.',
    ],
};
/** Files at the asset root, outside any group directory. */
const ROOT_FILES = [
    ['SKILL.md', 'rewritten', 'The mode body: non-negotiables, skill routing, playbook routing, autonomy, reply rules.'],
    ['worker.md', 'rewritten', 'Standing orders every subagent reads first, ported from upstream.'],
];
const GROUPS = [
    ['playbooks', 'Playbooks'],
    ['skills', 'Skills'],
    ['agents', 'Subagents'],
    ['automations', 'Automations'],
    ['guides', 'Guides'],
];
const registry = JSON.parse(await readFile(join(ASSETS, 'registry.json'), 'utf8'));
async function listFiles(dir) {
    const out = [];
    for (const item of await readdir(join(ASSETS, dir), { withFileTypes: true })) {
        if (item.isDirectory()) {
            out.push(...(await listFiles(`${dir}/${item.name}`)).map((p) => `${item.name}/${p}`));
        }
        else if (item.name.endsWith('.md')) {
            out.push(item.name);
        }
    }
    return out.sort();
}
const counts = { 'as-is': 0, rewritten: 0, substitute: 0, preserved: 0 };
const lines = [];
lines.push('# Coverage');
lines.push('');
lines.push('What this bundle contains, and how faithfully each file behaves on DeepSeek Harness.');
lines.push('');
lines.push('- **as-is** — no Cursor-specific primitive, ported unchanged.');
lines.push('- **rewritten** — instructions translated to DSH primitives by hand.');
lines.push('- **substitute** — the Cursor capability has no equivalent here; the file names the DSH path that replaces it.');
lines.push('- **preserved** — shipped as reference material, not reachable from any instruction surface.');
lines.push('');
lines.push('## Root');
lines.push('');
lines.push('| File | Status | Note |');
lines.push('|---|---|---|');
for (const [file, status, note] of ROOT_FILES) {
    counts[status] += 1;
    lines.push(`| [\`${file}\`](../${file}) | ${status} | ${note} |`);
}
lines.push('');
for (const [dir, title] of GROUPS) {
    const files = await listFiles(dir);
    if (files.length === 0)
        continue;
    lines.push(`## ${title}`);
    lines.push('');
    lines.push('| File | Status | Note |');
    lines.push('|---|---|---|');
    for (const file of files) {
        const path = `${dir}/${file}`;
        const note = NOTES[path];
        const preserved = dir === 'automations';
        const status = note === undefined ? (preserved ? 'preserved' : 'as-is') : note[0];
        const text = note === undefined
            ? (preserved ? 'Cursor automation pack, kept for reference and not wired to any DSH surface.' : 'No Cursor-specific instruction.')
            : note[1];
        counts[status] += 1;
        const link = `[\`${file}\`](../${path})`;
        lines.push(`| ${link} | ${status} | ${text} |`);
    }
    lines.push('');
}
lines.push('## Totals');
lines.push('');
lines.push(`- as-is: ${counts['as-is']}`);
lines.push(`- rewritten: ${counts.rewritten}`);
lines.push(`- substitute: ${counts.substitute}`);
lines.push(`- preserved (not wired): ${counts.preserved}`);
lines.push('');
lines.push(`${registry.count} skills are registered from this tree (${registry.entries.filter((e) => e.modelInvocable).length} model-invocable).`);
await writeFile(OUTPUT, `${lines.join('\n')}\n`, 'utf8');
console.log(`wrote ${OUTPUT}`);
console.log(JSON.stringify(counts));
