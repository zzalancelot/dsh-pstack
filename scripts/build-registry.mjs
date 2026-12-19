#!/usr/bin/env node
// Generated from scripts/build-registry.mts by npm run build:tools.
/**
 * Builds assets/registry.json from the SKILL.md frontmatter of every bundled skill.
 *
 * Run after adding, renaming, or editing a skill's frontmatter:
 *   node scripts/build-registry.mjs
 *
 * The provider reads the generated file, so this script is the only place that
 * knows how skills are laid out on disk.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const ASSETS = fileURLToPath(new URL('../assets/', import.meta.url));
const OUTPUT = join(ASSETS, 'registry.json');
const toBool = (value, fallback) => value === undefined ? fallback : /^(true|yes|on|1)$/i.test(String(value).trim());
/** Minimal frontmatter reader for the shapes this repository uses. */
function parseFrontmatter(text) {
    if (!text.startsWith('---'))
        return {};
    const end = text.indexOf('\n---', 3);
    const block = text.slice(3, end === -1 ? undefined : end);
    const lines = block.split('\n');
    const fields = {};
    for (let i = 0; i < lines.length; i += 1) {
        const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i]);
        if (match === null)
            continue;
        const key = match[1];
        let value = match[2];
        if (/^[>|][-+]?$/.test(value)) {
            const fold = value.startsWith('>');
            const buffer = [];
            while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) {
                i += 1;
                buffer.push(lines[i].trim());
            }
            value = fold ? buffer.filter(Boolean).join(' ') : buffer.join('\n');
        }
        else if (value.startsWith('"') || value.startsWith("'")) {
            const quote = value[0];
            while (!value.trimEnd().endsWith(quote) && i + 1 < lines.length) {
                i += 1;
                value += ` ${lines[i].trim()}`;
            }
            value = value.trim().replace(new RegExp(`^\\${quote}|\\${quote}$`, 'g'), '');
        }
        fields[key] = String(value).trim();
    }
    return fields;
}
async function entryFromSkill(bodyPath, group) {
    const text = await readFile(join(ASSETS, bodyPath), 'utf8');
    const meta = parseFrontmatter(text);
    const dir = bodyPath.includes('/') ? bodyPath.slice(0, bodyPath.lastIndexOf('/') + 1) : '';
    const name = meta.name;
    if (name === undefined || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
        throw new Error(`${bodyPath}: missing or invalid frontmatter name`);
    }
    if (meta.description === undefined || meta.description === '') {
        throw new Error(`${bodyPath}: missing description`);
    }
    return {
        name,
        description: meta.description,
        ...(meta.whenToUse === undefined ? {} : { whenToUse: meta.whenToUse }),
        group,
        body: bodyPath,
        resourceBase: dir === '' ? './' : dir,
        modelInvocable: !toBool(meta['disable-model-invocation'], false),
        userInvocable: toBool(meta['user-invocable'], true),
    };
}
const entries = [];
entries.push(await entryFromSkill('SKILL.md', 'router'));
const retirementsPath = join(ASSETS, 'retirements.json');
const retired = new Set();
if (existsSync(retirementsPath)) {
    const parsed = JSON.parse(await readFile(retirementsPath, 'utf8'));
    for (const entry of parsed.retired ?? []) {
        // A partial retirement keeps the skill live with fewer obligations.
        if (typeof entry.skill === 'string' && (entry.scope === 'full' || entry.gate === 'R3')) {
            retired.add(entry.skill);
        }
    }
}
const skillNames = (await readdir(join(ASSETS, 'skills'), { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .map((item) => item.name)
    .filter((name) => !retired.has(name))
    .sort();
for (const name of skillNames) {
    entries.push(await entryFromSkill(`skills/${name}/SKILL.md`, 'skill'));
}
const principleNames = (await readdir(join(ASSETS, 'references/principles')))
    .filter((name) => name.endsWith('.md'))
    .map((name) => name.slice(0, -3))
    .sort();
for (const name of principleNames) {
    entries.push(await entryFromSkill(`references/principles/${name}.md`, 'principle'));
}
for (const entry of entries) {
    if (retired.has(entry.name)) {
        throw new Error(`${entry.name}: retired in assets/retirements.json but still built from ${entry.body}`);
    }
}
const seen = new Set();
for (const entry of entries) {
    if (seen.has(entry.name))
        throw new Error(`duplicate skill name: ${entry.name}`);
    seen.add(entry.name);
}
const registry = {
    version: 2,
    generatedBy: 'scripts/build-registry.mjs',
    count: entries.length,
    entries,
};
await writeFile(OUTPUT, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
console.log(`wrote ${entries.length} entries to assets/registry.json`);
console.log(`  model-invocable: ${entries.filter((e) => e.modelInvocable).length}`);
console.log(`  user-invocable:  ${entries.filter((e) => e.userInvocable).length}`);
