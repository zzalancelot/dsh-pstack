#!/usr/bin/env node
// Generated from scripts/check-links.mts by npm run build:tools.
/**
 * Checks relative Markdown links in assets, docs and project READMEs, plus
 * literal package inclusions and locale detail paths.
 *
 * The port moved files, so upstream's relative links (`../poteto-mode/playbooks`,
 * `../../docs/guide/…`) point at paths that no longer exist. A dead link in a
 * playbook is a step the agent cannot follow, and it fails silently.
 *
 *   node scripts/check-links.mjs
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ASSETS = fileURLToPath(new URL('../assets/', import.meta.url));
const REPO = fileURLToPath(new URL('../', import.meta.url));
const LINK = /\]\(([^)\s]+)\)/g;
const problems = [];
async function exists(path) {
    try {
        await stat(path);
        return true;
    }
    catch {
        return false;
    }
}
async function check(path) {
    const rel = path.slice(REPO.length);
    if (rel.startsWith('assets/guides/'))
        return; // Preserved upstream documentation.
    const text = await readFile(path, 'utf8');
    for (const match of text.matchAll(LINK)) {
        const target = match[1];
        if (/^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith('#'))
            continue;
        const cleaned = target.split('#')[0];
        if (cleaned === '')
            continue;
        if (!(await exists(resolve(dirname(path), cleaned)))) {
            problems.push({ file: rel, line: text.slice(0, match.index).split('\n').length, target });
        }
    }
}
async function walk(dir) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, item.name);
        if (item.isDirectory()) {
            await walk(path);
            continue;
        }
        if (!item.name.endsWith('.md'))
            continue;
        await check(path);
    }
}
await walk(ASSETS);
await walk(join(REPO, 'docs'));
await check(join(REPO, 'README.md'));
await check(join(REPO, 'README.zh.md'));
const pkg = JSON.parse(await readFile(join(REPO, 'package.json'), 'utf8'));
for (const target of pkg.files.filter((value) => !value.includes('*'))) {
    if (!(await exists(join(REPO, target))))
        problems.push({ file: 'package.json', line: 1, target });
}
for (const name of ['en', 'zh']) {
    const file = `locale/${name}.json`;
    const locale = JSON.parse(await readFile(join(REPO, file), 'utf8'));
    if (!(await exists(join(REPO, locale.meta.detail))))
        problems.push({ file, line: 1, target: locale.meta.detail });
}
if (problems.length === 0) {
    console.log('assets, docs, README links, package inclusions and locale detail paths resolve');
    process.exit(0);
}
console.error(`${problems.length} broken relative link(s):`);
for (const problem of problems) {
    console.error(`  ${problem.file}:${problem.line}  ->  ${problem.target}`);
}
process.exit(1);
