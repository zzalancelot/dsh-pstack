#!/usr/bin/env node
// Generated from scripts/check-decisions.mts by npm run build:tools.
/**
 * Audits the decision log.
 *
 * A decision log is evidence only while its shape is checkable. This script is
 * the machine half of `assets/references/decision-log.md`: it cannot judge
 * whether a decision was right, only that each row is well formed, points at
 * something that exists, and ends in a word from the agreed vocabulary.
 *
 *   node scripts/check-decisions.mjs                     # audit, grandfathering the frozen prefix
 *   node scripts/check-decisions.mjs --config scripts/check-decisions.json  # use this checkout's paths
 *   node scripts/check-decisions.mjs --base <commit>      # explicit baseline instead of the marker file
 *   node scripts/check-decisions.mjs --strict             # ignore the baseline; audit every row
 *   node scripts/check-decisions.mjs --format-only        # no Git guarantee, explicitly format only
 *   node scripts/check-decisions.mjs --require-verifier <id> # require that exact independent PASS row
 *   node scripts/check-decisions.mjs --allow-unverified-pr # accept pr: pointers without checking them
 *
 * Hard rules are the ones the upstream template actually states: the header, six
 * single-line cells, an ISO8601 instant, and an append-only history. Evidence
 * shape and result wording are advice, because upstream's own example rows use
 * prose there.
 *
 * Exit 0 when clean, 1 when a row breaks a hard rule, 2 when the invocation
 * itself cannot be trusted: no baseline in normal mode, a baseline that does
 * not contain the log, or no git work tree.
 *
 * Rows that existed before the baseline are exempt from the pointer and result
 * rules, because rewriting history to satisfy a new protocol would be worse
 * than the mismatch. They are still checked for shape, and the baseline commit
 * protects them byte for byte.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve as resolvePath, isAbsolute, relative } from 'node:path';
const DEFAULTS = { file: 'decisions.tsv', baselineFile: '.decisions-baseline' };
const HEADER = ['ts', 'phase', 'decision', 'why', 'evidence', 'result'];
const RESULTS = /^(PASS|FAIL|BLOCKED|DEFERRED|tests green|reverted|pixel-diff 0|INCONCLUSIVE|open)(: .+)?$/;
const POINTERS = [
    /^commit:[0-9a-f]{7,40}$/,
    /^pr:[\w.-]+\/[\w.-]+#[1-9]\d*$/,
    /^artifact:[\w./-]+$/,
    /^[\w./-]+(?::\d+)?$/,
];
function parseArgs(argv) {
    const options = { ...DEFAULTS, base: undefined, strict: false, allowUnverifiedPr: false, formatOnly: false, requireVerifier: undefined };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--file')
            options.file = argv[++i];
        else if (arg === '--base')
            options.base = argv[++i];
        else if (arg === '--baseline-file')
            options.baselineFile = argv[++i];
        else if (arg === '--config') {
            const config = JSON.parse(readFileSync(argv[++i], 'utf8'));
            Object.assign(options, config);
        }
        else if (arg === '--strict')
            options.strict = true;
        else if (arg === '--format-only')
            options.formatOnly = true;
        else if (arg === '--require-verifier') {
            options.requireVerifier = argv[++i];
            if (!options.requireVerifier || options.requireVerifier.startsWith('--')) {
                console.error('--require-verifier needs an exact verification id');
                process.exit(2);
            }
        }
        else if (arg === '--allow-unverified-pr')
            options.allowUnverifiedPr = true;
        else {
            console.error(`unknown argument: ${arg}`);
            process.exit(2);
        }
    }
    return options;
}
function git(args, options = {}) {
    return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
}
function repoRoot() {
    try {
        return git(['rev-parse', '--show-toplevel'], { stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    }
    catch {
        console.error('not inside a git work tree: the append-only guarantee needs git history');
        process.exit(2);
    }
}
const options = parseArgs(process.argv.slice(2));
const root = options.formatOnly ? process.cwd() : repoRoot();
const logPath = isAbsolute(options.file) ? options.file : join(root, options.file);
const logRel = relative(root, logPath);
if (!existsSync(logPath)) {
    console.error(`decision log not found: ${logRel}`);
    process.exit(2);
}
function resolveBaseline() {
    if (options.formatOnly)
        return undefined;
    if (options.strict)
        return undefined;
    if (options.base !== undefined)
        return options.base;
    const markerPath = isAbsolute(options.baselineFile) ? options.baselineFile : join(root, options.baselineFile);
    if (!existsSync(markerPath))
        return undefined;
    const marker = readFileSync(markerPath, 'utf8').trim();
    return marker === '' ? undefined : marker;
}
const baseline = resolveBaseline();
let frozenPrefix = '';
if (baseline === undefined && !options.strict && !options.formatOnly) {
    console.error('no baseline: pass --base <commit>, write the marker file, or use --strict for a full-protocol diagnostic.\n' +
        'An unbaselined run cannot tell an append from a rewrite, so it refuses rather than guessing.');
    process.exit(2);
}
if (baseline !== undefined) {
    try {
        frozenPrefix = git(['show', `${baseline}:${logRel}`]);
    }
    catch {
        console.error(`baseline ${baseline} does not contain ${logRel}: the append-only check cannot run`);
        process.exit(2);
    }
}
const current = readFileSync(logPath, 'utf8');
const errors = [];
const warnings = [];
if (baseline !== undefined && !current.startsWith(frozenPrefix)) {
    errors.push({
        line: '-',
        field: 'history',
        message: `the file no longer starts with the frozen baseline ${baseline}; history was rewritten`,
    });
}
const frozenRows = frozenPrefix === '' ? 0 : frozenPrefix.replace(/\n$/, '').split('\n').length - 1;
const physical = current.replace(/\n$/, '').split('\n');
if (options.requireVerifier && !physical.slice(1).some(raw => {
    const cells = raw.split('\t');
    return cells.length === 6 && /^PASS: /.test(cells[5])
        && /(?:^| )reviewer=cli:[a-z0-9-]+(?: |$)/.test(cells[5])
        && cells[5].split(' ').includes(`verification=${options.requireVerifier}`)
        && existsSync(join(root, cells[4]));
}))
    errors.push({ line: '-', field: 'verification', message: 'no PASS row with the required reviewer identity, verification id and existing evidence' });
physical.forEach((raw, index) => {
    const lineNumber = index + 1;
    const grandfather = lineNumber <= frozenRows + 1;
    if (index === 0) {
        if (raw !== HEADER.join('\t')) {
            errors.push({ line: lineNumber, field: 'header', message: `expected ${HEADER.join(' / ')}` });
        }
        return;
    }
    if (raw.trim() === '') {
        errors.push({ line: lineNumber, field: 'row', message: 'blank row' });
        return;
    }
    if (raw.includes('\t\t')) {
        errors.push({ line: lineNumber, field: 'row', message: 'empty cell between tabs' });
    }
    const cells = raw.split('\t');
    if (cells.length !== HEADER.length) {
        errors.push({ line: lineNumber, field: 'row', message: `${cells.length} cells, expected ${HEADER.length}` });
        return;
    }
    const row = Object.fromEntries(HEADER.map((key, i) => [key, cells[i]]));
    for (const key of HEADER) {
        if (row[key].trim() === '')
            errors.push({ line: lineNumber, field: key, message: 'empty' });
        if (row[key].includes('\n'))
            errors.push({ line: lineNumber, field: key, message: 'multi-line cell' });
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(row.ts)) {
        errors.push({ line: lineNumber, field: 'ts', message: `not an ISO8601 instant with an offset: ${row.ts}` });
    }
    if (grandfather)
        return;
    const pointer = row.evidence;
    const matches = POINTERS.some((pattern) => pattern.test(pointer));
    if (!matches) {
        warnings.push({
            line: lineNumber,
            field: 'evidence',
            message: `prefer a pointer. Use commit:<sha>, pr:<owner>/<repo>#<n>, artifact:<path>, or <path>[:line]. Got: ${pointer}`,
        });
    }
    const pathPart = pointer.startsWith('artifact:') ? pointer.slice('artifact:'.length) : pointer;
    if (matches && !pointer.startsWith('commit:') && !pointer.startsWith('pr:')) {
        const [filePart, linePart] = pathPart.includes(':') ? pathPart.split(':') : [pathPart, undefined];
        const target = resolvePath(root, filePart);
        const rel = relative(root, target);
        if (rel.startsWith('..') || isAbsolute(rel)) {
            warnings.push({ line: lineNumber, field: 'evidence', message: `pointer leaves the repository: ${filePart}` });
        }
        else if (!existsSync(target)) {
            warnings.push({ line: lineNumber, field: 'evidence', message: `pointer does not resolve: ${filePart}` });
        }
        else if (statSync(target).isDirectory()) {
            warnings.push({ line: lineNumber, field: 'evidence', message: `pointer is a directory, not a file: ${filePart}` });
        }
        else if (linePart !== undefined) {
            const lines = readFileSync(target, 'utf8').split('\n').length;
            if (Number(linePart) < 1 || Number(linePart) > lines) {
                warnings.push({ line: lineNumber, field: 'evidence', message: `${filePart}:${linePart} is past the end (${lines} lines)` });
            }
        }
    }
    if (pointer.startsWith('commit:') && !options.formatOnly) {
        const sha = pointer.slice('commit:'.length);
        try {
            const type = git(['cat-file', '-t', sha]).trim();
            if (type !== 'commit')
                warnings.push({ line: lineNumber, field: 'evidence', message: `${sha} is a ${type}, not a commit` });
        }
        catch {
            warnings.push({ line: lineNumber, field: 'evidence', message: `no such commit in this repository: ${sha}` });
        }
    }
    if (pointer.startsWith('pr:')) {
        const message = `pull request ${pointer.slice(3)} cannot be verified offline`;
        warnings.push({ line: lineNumber, field: 'evidence', message });
    }
    if (!RESULTS.test(row.result)) {
        warnings.push({
            line: lineNumber,
            field: 'result',
            message: `not one of the documented result words (PASS, FAIL, BLOCKED, DEFERRED, tests green, reverted, pixel-diff 0, INCONCLUSIVE, open). Upstream allows open text, so this is advice. Got: ${row.result}`,
        });
    }
});
const audited = physical.length - 1 - frozenRows;
for (const warning of warnings) {
    console.warn(`warn  line ${warning.line}  ${warning.field}: ${warning.message}`);
}
if (errors.length === 0) {
    if (options.formatOnly) {
        console.log(`${logRel}: FORMAT ONLY, ${physical.length - 1} rows conforming; append-only history NOT VERIFIED`);
        process.exit(0);
    }
    console.log(`${logRel}: ${physical.length - 1} rows, ${frozenRows} frozen at ${baseline ?? '(no baseline)'}, ${audited} audited, all conforming`);
    process.exit(0);
}
console.error(`${logRel}: ${errors.length} violation(s) across ${physical.length - 1} rows (${frozenRows} frozen, ${audited} audited)`);
for (const error of errors) {
    console.error(`  line ${error.line}  ${error.field}: ${error.message}`);
}
console.error('\nA row that fails here is a claim nobody can check. Fix the row, not the checker.');
process.exit(1);
