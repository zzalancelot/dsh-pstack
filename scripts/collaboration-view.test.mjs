// Generated from scripts/collaboration-view.test.mts by npm run build:tools.
import { required } from './fixture-values.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import * as nodeModule from 'node:module';
// Only newer DSH host runtimes offer native TypeScript stripping.
const modules = nodeModule;
import { runInNewContext } from 'node:vm';
async function fixture(standalone = true) {
    const seats = new Map(), definitions = [], cleanup = [];
    let client;
    const react = { createElement: (type, props) => ({ type, props }) };
    runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), {
        window: { __ModuleLoader__: { load: ({ factory }) => { client = factory(() => react); } } },
        console: { info() { }, error() { } },
    });
    const ctx = {
        slots: { inject: (_slot, run) => run(), register: (spec, component) => { seats.set(spec.key ?? spec.id, component); return () => { }; } },
        get: () => ({ events: { register: (definition) => { definitions.push(definition); return () => { }; } } }),
        inject: (_services, run) => { if (standalone)
            run(ctx); },
        effect: (run) => { const dispose = run(); cleanup.push(dispose); return dispose; },
    };
    required(client).apply(ctx);
    return { seats, definition: definitions.find(d => d.kind === 'pstack-collaboration'),
        notice: definitions.find(d => d.kind === 'pstack-result-notice'), dispose: () => cleanup.forEach(run => run?.()) };
}
const resultMessage = (rpcId, text = '[pstack-result] Summarize in the user language. No new tasks. {}') => ({
    type: 'user/message', surfaceOp: 'append', data: { id: rpcId, role: 'user',
        source: { kind: 'user', rpcId }, content: [{ type: 'text', text }] },
});
test('Chat suppresses only internal pstack result prompts, including failed and multi-task goals', async () => {
    const notice = required((await fixture()).notice);
    const match = notice.match['user/message'];
    const id = 'session-abc/G-1/1/verified/task-1';
    assert.equal(notice.target, 'chat');
    assert.equal(match(resultMessage(id)).exclusive, true);
    assert.equal(match(resultMessage('session-abc/G-12/3/failed/task-12,task-15')).exclusive, true);
    assert.equal(match(resultMessage('session-abc/G-1/1/stage/task-1-parked-9,task-2-completed-7')).exclusive, true);
    assert.equal(match(resultMessage('session-abc/G-1/1/stage/arbitrary')), null);
    assert.equal(notice.buildViewNode({}), null);
    assert.equal(match(resultMessage('user-rpc')), null);
    assert.equal(match(resultMessage(id, 'Show the [pstack-result] format')), null);
    assert.equal(match({ ...resultMessage(id), surfaceOp: { op: 'replace' } }), null);
    const pasted = resultMessage(id);
    pasted.data.content.push({ type: 'text', text: 'Explain this' });
    assert.equal(match(pasted), null);
});
const call = (id, action = 'start') => ({ type: 'tool/call', seq: 4, time: 4,
    data: { callId: id, name: 'pstack_collaboration', turn: 1, step: 1, arguments: JSON.stringify({ action, title: '接口讨论', groupId: 'round' }) } });
const result = (id, tagged = true) => ({ type: 'tool/result', seq: 5, time: 5, surfaceOp: 'append',
    data: { message: { source: { kind: 'tool-result', callId: id }, content: [{ type: 'text', text: '{}' }] },
        ...(tagged ? { meta: { pstackCollaboration: true } } : {}) } });
test('discussion has its own Chat renderer, claims only its tool lifecycle and stays outside process folding', async () => {
    const { definition, seats } = await fixture();
    assert.ok(definition);
    assert.equal(typeof seats.get('pstack-collaboration'), 'function');
    const event = call('round');
    assert.equal(definition.match['tool/call'](event).exclusive, true);
    assert.equal(definition.match['tool/call']({ ...event, data: { ...event.data, name: 'read' } }), null);
    assert.equal(definition.match['tool/result'](result('round')).exclusive, true);
    assert.equal(definition.match['tool/result'](result('read', false)).exclusive, undefined);
    const location = { kind: 'step', turn: { turn: 1 }, step: { step: 1 } };
    const context = { key: 'node', id: 'round', start: { event, location } };
    context.state = definition.start(context, context.start);
    const node = definition.buildViewNode(context);
    assert.equal(node.target, 'chat');
    assert.equal(node.groupTree, 'turn');
    assert.equal(node.data.callId, 'round');
    assert.equal(node.anchorSeq, 4);
    const rendered = seats.get('pstack-collaboration')({ sessionId: 'parent', node });
    assert.equal(rendered.props.sessionId, 'parent');
    assert.equal(rendered.props.callId, 'round');
    assert.equal(seats.get('pstack_collaboration')({ phase: 'start', callId: 'round', block: node.data.block }), null);
    context.state = definition.update(context, { event: result('round') });
    assert.equal(definition.buildViewNode(context).data.phase, 'result');
    assert.equal(definition.buildViewNode(context).anchorSeq, 4);
    const finish = call('finish', 'finish');
    assert.equal(definition.buildViewNode({ ...context, start: { event: finish, location }, state: definition.start({}, { event: finish }) }), null);
    const cancel = call('cancel', 'cancel');
    assert.equal(definition.match['tool/call'](cancel).exclusive, true);
    assert.equal(definition.buildViewNode({ ...context, start: { event: cancel, location }, state: definition.start({}, { event: cancel }) }), null);
    assert.equal(definition.buildViewNode({ start: undefined, state: undefined }), null);
    const preparation = { type: 'assistant/live-chunk', data: { chunk: { type: 'tool-call-delta', id: 'incomplete', name: 'pstack_collaboration' } } };
    const preparing = definition.start({}, { event: preparation });
    assert.equal(definition.update({ state: preparing }, { event: result('incomplete', false) }), preparing);
    // PTC children get a standalone row without claiming their parent's tool tree.
    const nested = { type: 'tool/ptc-dispatch-start', seq: 8,
        data: { subCallId: 'nested', parentCallId: 'run-code', name: 'pstack_collaboration', arguments: { action: 'start', title: 'Nested discussion' } } };
    assert.equal(definition.match[nested.type](nested).exclusive, undefined);
    const nestedContext = { ...context, id: 'nested', start: { event: nested, location }, state: definition.start({}, { event: nested }) };
    assert.equal(definition.buildViewNode(nestedContext).data.callId, 'nested');
    assert.equal(definition.buildViewNode(nestedContext).groupTree, 'turn');
});
test('unsupported hosts keep the tool panel, and unprojected errors remain visible', async () => {
    const unsupported = await fixture(false);
    assert.equal(unsupported.definition, undefined);
    assert.ok(unsupported.seats.get('pstack_collaboration')({ phase: 'start', block: { argsRaw: '{"action":"start"}' } }));
    const supported = await fixture();
    assert.ok(supported.definition);
    assert.ok(supported.seats.get('pstack_collaboration')({ phase: 'result', block: { call: { argsRaw: '{"action":"finish"}' }, isError: true } }));
    const event = call('failed');
    const state = supported.definition.start({}, { event });
    const failure = result('failed', false);
    failure.data.message.isError = true;
    const updated = supported.definition.update({ state }, { event: failure });
    assert.equal(updated.block.isError, true);
    supported.dispose();
    assert.ok(supported.seats.get('pstack_collaboration')({ phase: 'start', block: { argsRaw: '{"action":"start"}' } }));
});
test('installed DSH assembler and grouping keep discussion outside tool groups through streaming, finish and replay', {
    skip: !process.env.DSH_HOST_MODULE_ROOT || !modules.stripTypeScriptTypes,
}, async (t) => {
    const root = required(process.env.DSH_HOST_MODULE_ROOT).replace(/\/?$/, '/');
    const work = await mkdtemp(join(tmpdir(), 'pstack-chat-native-'));
    t.after(() => rm(work, { recursive: true, force: true }));
    const store = join(work, 'store.mjs');
    // Observable plumbing is a fixture; the assembler, tool projection and process
    // grouping algorithms below are the installed host sources, unchanged.
    await writeFile(store, `export const notifySubscribers = listeners => { for (const run of listeners) run() };
export function createSnapshotStore(value) { const listeners=new Set(); return {getSnapshot:()=>value, set:next=>{value=next;notifySubscribers(listeners)}, subscribe:run=>{listeners.add(run);return()=>listeners.delete(run)}} }`);
    const req = createRequire(root + 'dsh/package.json');
    const compiled = new Map();
    async function loadSource(path) {
        if (compiled.has(path))
            return compiled.get(path);
        const out = join(work, `module-${compiled.size}.mjs`);
        compiled.set(path, out);
        if (!modules.stripTypeScriptTypes)
            throw Error('Missing TypeScript support');
        let code = modules.stripTypeScriptTypes(await readFile(path, 'utf8'), { mode: 'transform', disableExperimentalWarning: true });
        code = code.replace(/import\s*\{\s*\}\s*from\s*['"][^'"]+['"];?/g, '');
        code = code.replace(/^import\s*['"]@deepseek-ai\/dsh-api-session-controller\/client['"];?\s*$/gm, '');
        for (const match of [...code.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)]) {
            const spec = match[1];
            const target = spec.startsWith('.') ? await loadSource(resolve(dirname(path), spec))
                : spec === '@deepseek-ai/dsh-client-store' ? store : req.resolve(spec);
            code = code.replaceAll(`'${spec}'`, `'${pathToFileURL(target).href}'`).replaceAll(`"${spec}"`, `'${pathToFileURL(target).href}'`);
        }
        await writeFile(out, code);
        return out;
    }
    const native = async (pkg, file) => import(pathToFileURL(await loadSource(root + pkg + '/src/client/' + file)).href);
    const { ConversationNodeAssembler } = await native('dsh-client-ui-conversation', 'conversation/assembler.ts');
    const { toolDefinition } = await native('dsh-client-ui-chat', 'conversation-nodes/tool.ts');
    const { processGroupDefinition } = await native('dsh-client-ui-chat', 'conversation-nodes/process-groups.ts');
    const { definition, notice } = await fixture();
    assert.ok(definition && notice);
    const projected = { ...definition, match: (event) => definition.match[event.type]?.(event) ?? null };
    let rows = [];
    const view = { target: 'chat', create: () => ({ empty: [],
            replace: (input) => { rows = [...input.nodes]; return rows; },
            apply: (input) => { const next = new Map(rows.map(row => [row.key, row])); input.upserts.forEach((row) => next.set(row.key, row)); rows = [...next.values()]; return rows; },
        }) };
    const engine = new ConversationNodeAssembler({ entries: () => [toolDefinition, projected], fallbackEntry: () => undefined }, { entries: () => [view] });
    const events = [
        { type: 'turn/start', data: { turn: 1 } },
        { type: 'step/start', data: { turn: 1, step: 1 } },
        { type: 'assistant/live-chunk', data: { turn: 1, step: 1, chunk: { type: 'tool-call-delta', id: 'round', name: 'pstack_collaboration', argumentsDelta: '{' } } },
        { type: 'assistant/live-chunk', data: { turn: 1, step: 1, chunk: { type: 'tool-call-delta', id: 'round', argumentsDelta: '"action":"start"}' } } },
        call('round'), result('round'),
        { ...call('read'), data: { ...call('read').data, name: 'read', arguments: '{"path":"example.js"}' } }, result('read', false),
        call('finish', 'finish'), result('finish'),
        { type: 'step/end', data: { turn: 1, step: 1 } },
        { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    ].map((event, seq) => ({ event: { ...event, seq, time: seq } }));
    engine.activateTarget('chat');
    for (const entry of events) {
        engine.append(entry);
        engine.flush();
    }
    const verify = () => {
        const nodes = engine.snapshot('chat').filter((node) => node.visibility === 'visible').sort((a, b) => a.anchorSeq - b.anchorSeq);
        assert.equal(nodes.filter((node) => node.kind === 'pstack-collaboration').length, 1);
        assert.deepEqual(nodes.filter((node) => node.kind === 'tool-call').map((node) => node.data.root.callId), ['read']);
        const discussion = nodes.find((node) => node.kind === 'pstack-collaboration');
        assert.equal(discussion.data.phase, 'result');
        const keys = nodes.map((node) => node.key);
        const state = processGroupDefinition.create();
        processGroupDefinition.update({ state }, { kind: 'replace', order: keys,
            readNode: (key) => nodes.find((node) => node.key === key), readTurn: () => keys,
            readPosition: (key) => ({ turn: 1, previous: keys[keys.indexOf(key) - 1], next: keys[keys.indexOf(key) + 1] }),
            timeline: { turnOrder: [1], turns: new Map([[1, { status: 'closed' }]]) }, });
        const grouped = processGroupDefinition.buildGroups({ state });
        assert.ok(grouped.entries.some((entry) => entry.kind === 'node' && entry.key === discussion.key));
        assert.ok(grouped.groups.snapshots.every((group) => group.members.every((member) => member.key !== discussion.key)));
    };
    verify();
    engine.replaceWindow(events, false);
    engine.flush();
    verify();
    const shared = [
        events[0], events[1],
        { event: { ...call('shared'), seq: 2, data: { ...call('shared').data, name: 'pstack_task_create' } } },
        { event: { type: 'subagent/catalog', seq: 3, time: 3, data: { turn: 1, step: 1, childId: 'worker-a', name: 'A' } } },
    ];
    for (const action of ['retry', 'cancel']) {
        const data = { ...call(action).data, name: 'pstack_task_control', arguments: JSON.stringify({ action, taskId: 'task-1' }) };
        shared.push({ event: { ...call(action), seq: shared.length, data } });
    }
    engine.replaceWindow(shared, false);
    engine.flush();
    assert.deepEqual(engine.snapshot('chat').filter((node) => node.kind === 'pstack-collaboration').map((node) => node.data.callId).sort(), ['auto-worker-a', 'tasks-retry', 'tasks-shared']);
    const { messageDefinition } = await native('dsh-client-ui-chat', 'conversation-nodes/message.ts');
    const { assistantDefinition } = await native('dsh-client-ui-chat', 'conversation-nodes/assistant.ts');
    const filter = { ...notice, match: (event) => notice.match[event.type]?.(event) ?? null };
    const chat = new ConversationNodeAssembler({ entries: () => [messageDefinition, filter, assistantDefinition],
        fallbackEntry: () => undefined }, { entries: () => [view] });
    const messages = [
        { type: 'turn/start', data: { turn: 1 } },
        { type: 'step/start', data: { turn: 1, step: 1 } },
        resultMessage('user-rpc', '查看任务结果'),
        resultMessage('session-abc/G-1/1/verified/task-1'),
        { type: 'assistant/message', surfaceOp: 'append', data: { turn: 1, step: 1,
                message: { id: 'summary', role: 'assistant', content: [{ type: 'text', text: '方案已完成' }] } } },
    ].map((event, seq) => ({ event: { ...event, seq, time: seq } }));
    const visible = () => chat.snapshot('chat').filter((node) => node.visibility === 'visible')
        .sort((a, b) => a.anchorSeq - b.anchorSeq)
        .map((node) => [node.kind, node.anchorSeq]);
    chat.activateTarget('chat');
    for (const entry of messages) {
        chat.append(entry);
        chat.flush();
    }
    assert.deepEqual(visible(), [['user', 2], ['assistant-step', 4]]);
    chat.replaceWindow(messages, false);
    chat.flush();
    assert.deepEqual(visible(), [['user', 2], ['assistant-step', 4]]);
});
