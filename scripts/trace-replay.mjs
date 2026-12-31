// Generated from scripts/trace-replay.mts by npm run build:tools.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
/** Replay only the recorded prefix. No current workspace, clock, host or model access. */
export function replayTrace(json, through = Infinity) {
    const { manifest, events, integrity } = JSON.parse(json);
    if (manifest?.schemaVersion !== 1 || !Array.isArray(events))
        throw Error('Unsupported trace');
    const { digest, ...status } = integrity;
    const hash = createHash('sha256').update(JSON.stringify(manifest) + JSON.stringify(events) + JSON.stringify(status)).digest('hex');
    if (hash !== digest || events.length !== status.count)
        throw Error('Trace checksum or count mismatch');
    const workspaces = new Map(), contexts = new Map(), counts = new Map();
    const timeline = [];
    for (const [index, event] of events.entries()) {
        const { id, type, scope, snapshot, causedBy } = event;
        if (id !== index + 1 || (causedBy !== undefined && (!Number.isSafeInteger(causedBy) || causedBy < 1 || causedBy >= id)))
            throw Error('Invalid trace sequence or cause');
        if (id > through)
            continue;
        if (type === 'pstack.persist')
            workspaces.set(scope.sessionId, snapshot);
        if (type === 'context.filtered')
            contexts.set(scope.sessionId, snapshot);
        counts.set(type, (counts.get(type) ?? 0) + 1);
        timeline.push(event);
    }
    return { manifest, integrity, through: timeline.length, counts: Object.fromEntries(counts),
        workspaces: Object.fromEntries(workspaces), contexts: Object.fromEntries(contexts), timeline };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [, , path, end] = process.argv;
    if (!path || (end !== undefined && !/^\d+$/.test(end)))
        throw Error('Usage: node scripts/trace-replay.mjs trace.json [eventId]');
    const replay = replayTrace(await readFile(path, 'utf8'), end === undefined ? Infinity : Number(end));
    console.log(JSON.stringify(replay, null, 2));
}
