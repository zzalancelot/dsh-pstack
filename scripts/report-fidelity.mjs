#!/usr/bin/env node
// Generated from scripts/report-fidelity.mts by npm run build:tools.
/**
 * Compares this bundle with the upstream pstack checkout, file by file.
 *
 * The repository is the standard, so the claim "we ported it" needs a table
 * rather than an assertion. This walks the upstream tree, maps every path to
 * where this bundle keeps it, and records identical / changed / missing. Files
 * this bundle adds on its own are listed as extra.
 *
 *   node scripts/report-fidelity.mjs /path/to/pstack        # a checkout
 *   PSTACK_UPSTREAM=/path/to/pstack node scripts/report-fidelity.mjs
 *
 * Exit 0 always: the report is the product. Enforcement would need a decision
 * about which differences are allowed, and that belongs to a reviewer reading
 * the generated report. Redirect stdout to a temporary file to retain it.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const ASSETS = join(REPO, 'assets');
const ROOT = process.argv[2] ?? process.env.PSTACK_UPSTREAM ?? '';
if (!ROOT || !existsSync(join(ROOT, 'skills'))) {
    console.error('usage: node scripts/report-fidelity.mjs <path to a pstack checkout>');
    process.exit(2);
}
function upstreamCommit() {
    try {
        return execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    }
    catch {
        return undefined;
    }
}
/** Map an upstream-relative path to this bundle's path, or undefined when unported. */
function map(rel) {
    if (rel.startsWith('skills/principle-')) {
        const name = rel.slice('skills/principle-'.length).split('/')[0];
        return rel.endsWith('/SKILL.md') ? `references/principles/${name}.md` : undefined;
    }
    if (rel.startsWith('skills/poteto-mode/')) {
        const rest = rel.slice('skills/poteto-mode/'.length);
        if (rest === 'SKILL.md')
            return 'SKILL.md';
        if (rest === 'worker.md')
            return 'worker.md';
        if (rest.startsWith('playbooks/'))
            return rest;
        if (rest.startsWith('scripts/'))
            return rest;
        if (rest.startsWith('references/'))
            return rest;
        return undefined;
    }
    if (rel.startsWith('skills/')) {
        const [name, ...rest] = rel.slice('skills/'.length).split('/');
        return `skills/${name}/${rest.join('/')}`;
    }
    if (rel === 'agents/poteto-agent.md')
        return 'agents/pstack-agent.md';
    if (rel.startsWith('agents/'))
        return rel;
    if (rel.startsWith('docs/guide/'))
        return `guides/${rel.slice('docs/guide/'.length)}`;
    if (rel.startsWith('docs/harness/'))
        return `guides/harness/${rel.slice('docs/harness/'.length)}`;
    if (rel.startsWith('automations/'))
        return rel;
    if (rel === 'README.md')
        return '../README.md';
    if (rel === 'LICENSE')
        return '../LICENSES/pstack-MIT.txt';
    return undefined;
}
function walk(dir, out = []) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, item.name);
        if (item.isDirectory())
            walk(path, out);
        else
            out.push(path);
    }
    return out;
}
const upstreamFiles = walk(join(ROOT, 'skills'))
    .concat(existsSync(join(ROOT, 'agents')) ? walk(join(ROOT, 'agents')) : [])
    .concat(existsSync(join(ROOT, 'docs/guide')) ? walk(join(ROOT, 'docs/guide')) : [])
    .concat(existsSync(join(ROOT, 'docs/harness')) ? walk(join(ROOT, 'docs/harness')) : [])
    .concat(existsSync(join(ROOT, 'automations')) ? walk(join(ROOT, 'automations')) : [])
    .map((path) => relative(ROOT, path))
    .sort();
const rows = [];
const covered = new Set();
for (const rel of upstreamFiles) {
    const target = map(rel);
    if (target === undefined) {
        rows.push({ upstream: rel, ours: '—', status: 'not ported' });
        continue;
    }
    covered.add(target);
    const ours = join(ASSETS, target);
    const theirs = join(ROOT, rel);
    if (!existsSync(ours)) {
        rows.push({ upstream: rel, ours: target, status: 'missing' });
        continue;
    }
    const same = statSync(ours).isFile() && readFileSync(ours).equals(readFileSync(theirs));
    rows.push({ upstream: rel, ours: target, status: same ? 'identical' : 'changed' });
}
const extras = walk(ASSETS)
    .map((path) => relative(ASSETS, path))
    .filter((rel) => !covered.has(rel))
    .sort();
for (const rel of extras)
    rows.push({ upstream: '—', ours: rel, status: 'extra' });
const counts = rows.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1;
    return acc;
}, {});
const md = [];
md.push('# Fidelity against the upstream checkout');
md.push('');
md.push('The repository is the standard. This is the claim, file by file, so a reviewer can check a line instead of trusting a summary.');
md.push('');
md.push(`- Upstream: \`${ROOT}\``);
const commit = upstreamCommit();
if (commit !== undefined)
    md.push(`- Commit: \`${commit}\``);
md.push('');
md.push('## Counts');
md.push('');
for (const [key, value] of Object.entries(counts).sort())
    md.push(`- **${key}**: ${value}`);
md.push('');
md.push('## Files');
md.push('');
md.push('| Upstream | This bundle | Status |');
md.push('|---|---|---|');
for (const row of rows)
    md.push(`| \`${row.upstream}\` | \`${row.ours}\` | ${row.status} |`);
md.push('');
md.push('## Reading the statuses');
md.push('');
md.push('- **identical** — byte for byte the same file. Nothing to review.');
md.push('- **changed** — translated so the instruction can run on this host. `assets/references/dsh-mapping.md` lists the substitutions; a change that is not on that list is a defect.');
md.push('- **extra** — port scaffolding the upstream checkout does not have: the provider, the registry, the checks, the settings, the reference documents.');
md.push('- **missing** — should not appear. Regenerate after every ported change.');
md.push('- **not ported** — upstream ships a file whose capability this host cannot reach. `assets/references/coverage.md` records why.');
md.push('');
md.push('```');
md.push('node scripts/report-fidelity.mjs /path/to/pstack');
md.push('```');
process.stdout.write(`${md.join('\n')}\n`);
