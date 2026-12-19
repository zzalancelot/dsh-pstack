// Generated from scripts/lint.mts by npm run build:tools.
import ts from 'typescript';
import { readFile, readdir } from 'node:fs/promises';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../src/', import.meta.url));
const graph = new Map();
const errors = [];
for (const path of await readdir(root, { recursive: true })) {
    if (!/\.(?:mts|tsx?)$/.test(path))
        continue;
    const name = join(root, path);
    const text = await readFile(name, 'utf8');
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest);
    const imports = [];
    graph.set(path, imports);
    if (/@ts-(?:ignore|nocheck|expect-error)/.test(text))
        errors.push(path + ' suppresses type checking');
    function walk(node) {
        if (node.kind === ts.SyntaxKind.AnyKeyword || ts.isAsExpression(node) && ts.isAsExpression(node.expression)) {
            errors.push(path + ' unsafe type at line ' + (file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1));
        }
        const target = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
            : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
        if (target && ts.isStringLiteral(target)) {
            const spec = target.text;
            const local = spec.startsWith('.');
            const source = path.split(/[\\/]/)[0];
            const dest = local ? relative(root, resolve(dirname(name), spec)) : spec;
            const layer = dest.split(/[\\/]/)[0];
            if (local ? layer !== source && layer !== 'shared' : source !== 'host' && !['react', 'react-dom'].includes(spec)) {
                errors.push(path + ' imports ' + spec);
            }
            if (local && !(ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) && !(ts.isExportDeclaration(node) && node.isTypeOnly))
                imports.push(dest);
        }
        ts.forEachChild(node, walk);
    }
    walk(file);
}
const done = new Set();
function check(path, stack) {
    if (stack.includes(path))
        errors.push([...stack, path].join(' -> '));
    if (done.has(path))
        return;
    done.add(path);
    for (const target of graph.get(path) ?? []) {
        const base = target.replace(/\.m?js$/, '');
        const actual = ['.mts', '.ts', '.tsx', '/index.ts', '/index.tsx'].map(ext => base + ext).find(file => graph.has(file));
        if (actual)
            check(actual, [...stack, path]);
    }
}
for (const path of graph.keys())
    check(path, []);
if (errors.length)
    throw new Error(errors.join('\n'));
console.log('Checked types, imports and cycles across ' + graph.size + ' source files');
