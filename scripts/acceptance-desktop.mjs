#!/usr/bin/env node
// Generated from scripts/acceptance-desktop.mts by npm run build:tools.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { connect, until } from './acceptance-cdp.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const app = '/Applications/DeepSeek Harness.app/Contents';
const executable = process.env.DSH_TEST_EXECUTABLE ?? join(app, 'MacOS/DeepSeek Harness');
const modules = process.env.DSH_HOST_MODULE_ROOT ?? join(app, 'Resources/app.asar/dsh/node_modules/@deepseek-ai');
const tmp = await mkdtemp(join(tmpdir(), 'pstack-desktop-'));
const home = join(tmp, 'dsh'), user = join(tmp, 'user'), profile = join(home, 'profiles/desktop');
const env = { PATH: process.env.PATH, LANG: 'zh_CN.UTF-8', TMPDIR: tmp, HOME: tmp, DSH_HOME: home };
let child, page;
try {
    // Desktop extends the shipped web profile with its native host bundle.
    await mkdir(user);
    await promisify(execFile)(executable, [join(modules, 'dsh/lib/bin.js'), 'web', '--help'], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 30000 });
    await cp(join(home, 'profiles/web'), profile, { recursive: true });
    const pkg = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'));
    const { name } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    pkg.name = 'dsh-profile-desktop';
    pkg.dsh.profile.bundles.push('@deepseek-ai/dsh-desktop-host', name);
    pkg.dependencies[name] = 'file:' + root;
    await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
    await mkdir(join(profile, 'node_modules'), { recursive: true });
    await symlink(root, join(profile, 'node_modules', name));
    const desktop = child = spawn(executable, ['--user-data-dir=' + user, '--remote-debugging-port=0',
        '--remote-debugging-address=127.0.0.1', '--disable-background-networking', '--no-first-run'], { env, stdio: 'ignore' });
    await once(child, 'spawn');
    const port = await until(async () => {
        if (desktop.exitCode !== null)
            throw Error('Desktop exited during startup');
        return (await readFile(join(user, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
    });
    assert.match(port, /^\d+$/);
    const list = () => fetch('http://127.0.0.1:' + port + '/json/list').then(r => r.json());
    const target = await until(async () => (await list()).find((t) => t.type === 'page' && t.url !== 'about:blank'));
    const targetPage = page = await connect(target.webSocketDebuggerUrl);
    const evaluate = async (expression) => {
        const out = await targetPage.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (out.exceptionDetails)
            throw Error(out.exceptionDetails.text);
        return out.result.value;
    };
    for (const label of ['插件', '查看 DSH pstack']) {
        const exact = `document.querySelector('button[aria-label="${label}"]')`;
        const button = label === '插件' ? exact :
            `(${exact} ?? [...document.querySelectorAll('button,[role=button],[role=treeitem],span')].find(e=>e.textContent.trim()==='DSH pstack'))`;
        await until(() => evaluate('!!' + button));
        await evaluate(button + '.click()');
    }
    const concurrency = 'document.querySelector("select[aria-label=并行工作会话上限]")';
    await until(() => evaluate('!!' + concurrency));
    const sections = await evaluate("document.querySelector('.pstack-settings').innerText");
    assert.ok(sections.indexOf('独立评审') >= 0 && sections.indexOf('独立评审') < sections.indexOf('多 Agent 协作'));
    assert.equal(await evaluate(concurrency + '.value'), '0');
    const mode = await evaluate("(async()=> (await fetch('/api/dsh-pstack/config').then(r=>r.json())).config.collaboration)()");
    assert.equal(mode, 'gated');
    console.log('Desktop plugin UI, HTTP settings and defaults PASS');
}
finally {
    page?.close();
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        const timer = setTimeout(() => child?.kill('SIGKILL'), 5000);
        child.kill('SIGTERM');
        try {
            await exited;
        }
        finally {
            clearTimeout(timer);
        }
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
}
