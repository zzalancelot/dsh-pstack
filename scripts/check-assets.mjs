#!/usr/bin/env node
// Generated from scripts/check-assets.mts by npm run build:tools.
/**
 * Asserts that bundled instructions speak DSH, not Cursor.
 *
 * A Cursor primitive left in a playbook does not fail loudly. The agent reads a
 * step, cannot perform it, and continues as if it had. This check makes that
 * failure loud: run it before committing a ported file.
 *
 *   node scripts/check-assets.mjs
 *
 * Exit code 1 lists every unannotated hit. Documentation that exists to name the
 * missing primitive is exempt.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const ASSETS = fileURLToPath(new URL('../assets/', import.meta.url));
/** Files whose subject is the translation itself. */
const EXEMPT = new Set([
    'references/dsh-mapping.md',
    'references/coverage.md',
    'SKILL.md',
]);
/** Upstream prose, shipped as reference material rather than instructions. */
const EXEMPT_DIRS = ['guides/', 'automations/'];
const BANNED = [
    ['Task(', 'subagent'],
    ['subagent_type', 'subagent'],
    ['/loop', 'schedule_create'],
    ['control-ui', 'browser_*'],
    ['control-cli', 'bash or a project verify skill'],
    ['environment: "cloud"', 'worktree'],
    ["environment: 'cloud'", 'worktree'],
    ['AskQuestion', 'ask_user_question'],
    ['/deslop', 'unslop'],
    ['/create-skill', 'write SKILL.md'],
    ['~/.cursor', 'references/models.md or the project skill root'],
    ['.cursor/', 'the DSH project root, .dsh/'],
    ['agent-transcripts', 'the DSH session store'],
    ['poteto-mode', 'pstack-mode'],
    ['poteto-agent', 'a subagent brief that names SKILL.md'],
];
const hits = [];
async function walk(dir) {
    for (const item of await readdir(join(ASSETS, dir), { withFileTypes: true })) {
        const rel = dir === '' ? item.name : `${dir}/${item.name}`;
        if (item.isDirectory()) {
            await walk(rel);
            continue;
        }
        if (!item.name.endsWith('.md'))
            continue;
        if (EXEMPT.has(rel) || EXEMPT_DIRS.some((prefix) => rel.startsWith(prefix)))
            continue;
        const lines = (await readFile(join(ASSETS, rel), 'utf8')).split('\n');
        lines.forEach((line, index) => {
            for (const [token, replacement] of BANNED) {
                if (!line.includes(token))
                    continue;
                if (line.includes('cursor-ok'))
                    continue;
                hits.push({ file: rel, line: index + 1, token, replacement, text: line.trim().slice(0, 110) });
            }
        });
    }
}
await walk('');
if (hits.length === 0) {
    console.log('assets speak DSH: no unannotated Cursor primitive');
    process.exit(0);
}
const byFile = new Map();
for (const hit of hits) {
    if (!byFile.has(hit.file))
        byFile.set(hit.file, []);
    byFile.get(hit.file).push(hit);
}
console.error(`${hits.length} unannotated Cursor primitive(s) in ${byFile.size} file(s):`);
for (const [file, fileHits] of byFile) {
    console.error(`\n${file}`);
    for (const hit of fileHits) {
        console.error(`  ${hit.line}: ${hit.token} -> ${hit.replacement}`);
        console.error(`      ${hit.text}`);
    }
}
process.exit(1);
