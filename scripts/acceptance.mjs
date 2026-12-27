#!/usr/bin/env node
// Generated from scripts/acceptance.mts by npm run build:tools.
import { pause, until, connect } from './acceptance-cdp.mjs';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const run = promisify(execFile), root = fileURLToPath(new URL('../', import.meta.url));
const cdpUrl = process.env.PSTACK_BROWSER_CDP;
if (!cdpUrl)
    throw new Error('Set PSTACK_BROWSER_CDP to a local CDP browser endpoint; see docs/ACCEPTANCE.md');
const endpoint = new URL(cdpUrl);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))
    throw new Error('Acceptance CDP must be local');
const hostRoot = process.env.DSH_HOST_MODULE_ROOT ?? '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai';
const executable = process.env.DSH_TEST_EXECUTABLE ?? (hostRoot.includes('app.asar') ? '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' : process.execPath);
const cli = join(hostRoot, 'dsh/lib/bin.js');
const home = await mkdtemp(join(tmpdir(), 'pstack-acceptance-'));
const output = resolve(process.env.PSTACK_ACCEPTANCE_OUTPUT ?? join(root, 'artifacts/acceptance', new Date().toISOString().replaceAll(':', '-')));
await mkdir(output, { recursive: true });
const env = { ...process.env, DSH_HOME: home, PSTACK_ACCEPTANCE_HOME: home, DSH_HOST_MODULE_ROOT: hostRoot,
    ...(hostRoot.includes('app.asar') ? { ELECTRON_RUN_AS_NODE: '1' } : {}) };
const report = { date: new Date().toISOString(), plugin: JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version,
    scope: 'Real DSH Web, real plugin Client/HTTP/ConfigEditor and sandbox; deterministic child backend in native pipeline tests. No live LLM quality/cost test.', cases: [] };
let host, browser, page, contextId, hostLog = '', acceptDialog = true;
const record = (name) => { report.cases.push({ name, status: 'PASS' }); console.log(`PASS ${name}`); };
try {
    await run(executable, [cli, 'web', '--help'], { env, timeout: 30000 });
    const profile = join(home, 'profiles/web'), pkg = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'));
    const packageName = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).name;
    pkg.dependencies[packageName] = `file:${root}`;
    pkg.dsh.profile.bundles.push(packageName);
    await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
    const link = join(profile, 'node_modules', packageName);
    await mkdir(resolve(link, '..'), { recursive: true });
    await symlink(root, link, process.platform === 'win32' ? 'junction' : 'dir');
    const overlay = join(home, 'acceptance.patch.yml');
    await writeFile(overlay, JSON.stringify([{ insert: [
                { id: 'pstack-acceptance-probe', name: join(root, 'scripts/acceptance-probe.mjs') },
                { id: 'pstack-todo-acceptance-probe', name: join(root, 'scripts/todo-acceptance-probe.mjs') },
            ] }]));
    const server = host = spawn(executable, [cli, 'web', '--patch', overlay, '--host', '127.0.0.1', '--port', '0', '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [server.stdout, server.stderr])
        stream.on('data', chunk => { hostLog += String(chunk); });
    const url = await until(() => {
        if (server.exitCode !== null)
            throw new Error('Isolated DSH exited; inspect host.log');
        return hostLog.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)?.[0];
    });
    const version = await fetch(new URL('/json/version', cdpUrl)).then(r => r.json());
    browser = await connect(version.webSocketDebuggerUrl);
    contextId = (await browser.call('Target.createBrowserContext')).browserContextId;
    const targetId = (await browser.call('Target.createTarget', { url: 'about:blank', browserContextId: contextId })).targetId;
    const target = await until(async () => (await fetch(new URL('/json/list', cdpUrl)).then(r => r.json())).find((target) => target.id === targetId));
    const targetPage = page = await connect(target.webSocketDebuggerUrl);
    page.on('Page.javascriptDialogOpening', () => { void targetPage.call('Page.handleJavaScriptDialog', { accept: acceptDialog }); });
    await targetPage.call('Page.enable');
    await targetPage.call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1050, deviceScaleFactor: 1, mobile: false });
    const evaluate = async (expression) => {
        const value = await targetPage.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (value.exceptionDetails)
            throw new Error(value.exceptionDetails.exception?.description ?? value.exceptionDetails.text);
        return value.result.value;
    };
    const click = (text) => evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!b)throw new Error('Button missing');b.click();return true})()`);
    const field = 'document.querySelector("select[aria-label=每阶段人数上限]")';
    const concurrency = 'document.querySelector("select[aria-label=并行工作会话上限]")';
    const saved = () => until(() => evaluate(`[...document.querySelectorAll('.pstack-settings div')].some(e => !e.children.length && e.textContent.trim() === '已保存')`));
    const setCount = (value) => evaluate(`(()=>{const s=${field};s.value=${JSON.stringify(String(value))};s.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    const pluginEntry = `(document.querySelector('button[aria-label="查看 DSH pstack"]') ?? [...document.querySelectorAll('button,[role=button],[role=treeitem],span')].find(e=>e.textContent.trim()==='DSH pstack'))`;
    await targetPage.call('Page.navigate', { url });
    await until(() => evaluate(`!!document.querySelector('button[aria-label="插件"]')`));
    await until(async () => {
        await evaluate(`(()=>{const next=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='继续');if(next)next.click();else if(document.body.innerText.includes('开始使用'))document.querySelector('button[aria-label="关闭"]')?.click();return true})()`);
        return evaluate(`![...document.querySelectorAll('[role="dialog"]')].some(e=>e.textContent.includes('预览版说明')||e.textContent.includes('开始使用'))`);
    });
    await evaluate(`document.querySelector('button[aria-label="插件"]').click()`);
    await until(() => evaluate(`!!${pluginEntry}`));
    await evaluate(`${pluginEntry}.click()`);
    await until(() => evaluate(`!!${field}`));
    record('Installed plugin detail exposes the real settings page');
    const sections = await evaluate(`document.querySelector('.pstack-settings').innerText`);
    assert.ok(sections.indexOf('独立评审') >= 0 && sections.indexOf('独立评审') < sections.indexOf('多 Agent 协作'));
    assert.match(sections, /模型配置[\s\S]+CLI 配置[\s\S]+模型替换/);
    record('Review precedes collaboration and model settings group CLI paths and route replacement');
    const timeoutField = 'document.querySelector("input[aria-label=评审超时秒数]")';
    assert.equal(await evaluate(`${timeoutField}.value`), '600');
    await evaluate(`(()=>{const e=${timeoutField};Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'900');e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
    const autoAuthorizationField = 'document.querySelector("input[aria-label=自动授权子模型]")';
    assert.equal(await evaluate(`${autoAuthorizationField}.checked`), true);
    const auth = await evaluate(`(async()=>{const r=await fetch('/api/pstack-acceptance/authorization',{method:'POST'});const x=await r.json();if(!r.ok)throw new Error(x.error);return x})()`);
    assert.equal(auth.result.status, 'authorized', JSON.stringify(auth));
    assert.equal(auth.enabled, true);
    assert.deepEqual(auth.allowedModels, [{ provider: 'preserved', model: 'existing' }, { provider: 'openai', model: 'acceptance-coder' }, { provider: 'vendor', model: 'acceptance-review' }]);
    assert.deepEqual(auth.defaultModel, { provider: 'preserved', model: 'default' });
    assert.equal(auth.effective.routes.includes('openai/acceptance-coder'), true);
    for (const key of ['optOutUntouched', 'persistedRevisionChanged', 'repeatedWriteSkipped'])
        assert.equal(auth[key], true, JSON.stringify(auth));
    report.authorization = auth;
    record('Default model authorization writes through real SettingsForms and ConfigEditor, preserves existing routes/default and updates live native permissions');
    assert.equal(await evaluate(`${concurrency}.value`), '0');
    await setCount(2);
    await until(() => evaluate(`!!localStorage.getItem('dsh-pstack:settings-draft:v1')`));
    await click('保存设置');
    await saved();
    assert.equal(await evaluate(`(async()=> (await fetch('/api/dsh-pstack/config').then(r=>r.json())).config.discussionAgents)()`), 2);
    assert.equal(await evaluate(`(async()=> (await fetch('/api/dsh-pstack/config').then(r=>r.json())).config.verificationTimeoutSeconds)()`), 900);
    assert.equal(await evaluate(`(async()=> (await fetch('/api/dsh-pstack/config').then(r=>r.json())).config.taskConcurrency)()`), 0);
    record('Independent participant and unlimited session settings save through the real ConfigEditor');
    await setCount(3);
    const other = await evaluate(`(async()=>{const current=await fetch('/api/dsh-pstack/config').then(r=>r.json());return (await fetch('/api/dsh-pstack/config',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revision:current.revision,discussionAgents:4})})).status})()`);
    assert.equal(other, 200);
    await click('保存设置');
    await until(() => evaluate(`!!document.querySelector('[role="alert"]')?.textContent.includes('草稿已保留')`));
    assert.equal(await evaluate(`${field}.value`), '3');
    assert.equal(await evaluate(`(async()=> (await fetch('/api/dsh-pstack/config').then(r=>r.json())).config.discussionAgents)()`), 4);
    record('Concurrent writer produces a conflict without overwriting server or draft');
    await evaluate('window.__pstackAcceptanceReload = true');
    await targetPage.call('Page.reload');
    await until(() => evaluate(`window.__pstackAcceptanceReload !== true && document.readyState === 'complete' && !!document.querySelector('button[aria-label="插件"]')`));
    await evaluate(`(()=>{if(document.body.innerText.includes('开始使用'))document.querySelector('button[aria-label="关闭"]')?.click();if(!document.querySelector('select[aria-label="每阶段人数上限"]'))document.querySelector('button[aria-label="插件"]').click();return true})()`);
    await until(() => evaluate(`!!${pluginEntry} || !!${field}`));
    if (!await evaluate(`!!${field}`))
        await evaluate(`${pluginEntry}.click()`);
    await until(() => evaluate(`!!${field} && document.body.innerText.includes('已恢复草稿')`));
    assert.equal(await evaluate(`${field}.value`), '3');
    record('Reload restores the unsaved draft and warns about server changes');
    acceptDialog = false;
    await click('重新读取');
    assert.equal(await evaluate(`${field}.value`), '3');
    acceptDialog = true;
    await click('重新读取');
    await until(() => evaluate(`!!${field} && ${field}.value==='4'`));
    record('Discard requires confirmation and reloads the latest server version');
    const isolation = await evaluate(`(async()=>{const r=await fetch('/api/pstack-acceptance/research',{method:'POST'});const x=await r.json();if(!r.ok)throw new Error(x.error);return x})()`);
    for (const key of ['fsDenied', 'readSucceeded', 'shellDenied', 'escalationDenied', 'delegationDenied'])
        assert.equal(isolation[key], true, key);
    assert.equal(isolation.fsWriteExists, false);
    assert.equal(isolation.shellWriteExists, false);
    report.isolation = isolation;
    record('Real research preset permits reads and denies fs/shell writes, escalation and delegation');
    // Check the real UI/HTTP/save path with an isolated offline startup fixture.
    // This never invokes an authenticated reviewer or changes its user profile.
    const reviewerPath = join(home, 'offline-codex');
    await writeFile(reviewerPath, '#!/bin/sh\n[ "$1" = "--version" ] && [ "$#" = "1" ]\n');
    await chmod(reviewerPath, 0o755);
    await evaluate(`(()=>{const s=[...document.querySelectorAll('summary')].find(e=>e.textContent==='CLI 配置');if(!s.parentElement.open)s.click();return true})()`);
    const input = (label, value) => evaluate(`(()=>{const e=document.querySelector('input[aria-label=${JSON.stringify(label)}]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
    const addReviewer = async (path) => { await input('CLI 名称', 'codex'); await input('CLI 路径', path); await click('添加'); };
    const codexOption = `document.querySelector('select[aria-label="评审模型或 CLI"] option[value="codex"]')`;
    await addReviewer(reviewerPath + '.missing');
    await until(() => evaluate(`!!${codexOption}?.textContent.includes('不可用')`));
    assert.equal(await evaluate(`${codexOption}.disabled`), true);
    assert.equal(await evaluate(`(()=>{const add=document.querySelector('input[aria-label="CLI 名称"]'),remove=document.querySelector('button[aria-label="移除 codex"]');return !!(remove.compareDocumentPosition(add)&Node.DOCUMENT_POSITION_FOLLOWING)})()`), true);
    record('New unavailable CLI is disabled and the add row stays below custom entries');
    await addReviewer(reviewerPath);
    await until(() => evaluate(`!!${codexOption} && !${codexOption}.disabled`));
    assert.equal(await evaluate(`document.querySelectorAll('button[aria-label="移除 codex"]').length`), 1);
    await evaluate(`(()=>{const s=document.querySelector('select[aria-label="评审模型或 CLI"]');s.value='codex';s.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    await click('保存设置');
    await saved();
    const reviewerConfig = await evaluate(`(async()=> (await fetch('/api/dsh-pstack/config').then(r=>r.json())).config)()`);
    assert.equal(reviewerConfig.verificationCli, 'codex');
    assert.equal(reviewerConfig.cliPaths.codex, reviewerPath);
    assert.equal(reviewerConfig.discussionAgents, 4);
    await click('重新读取');
    await until(() => evaluate(`!!${codexOption} && !${codexOption}.disabled && document.querySelector('select[aria-label="评审模型或 CLI"]').value==='codex'`));
    record('A repaired custom Codex is immediately selectable as reviewer and survives save/reload without losing other settings');
    // Persisting a configured identity must not depend on filesystem health at
    // save time. Actual review/probing still refuses an unavailable executable.
    await rm(reviewerPath);
    const noExecutable = await evaluate(`(async()=> (await fetch('/api/dsh-pstack/cli-check',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:'codex',path:${JSON.stringify(reviewerPath)}})}).then(r=>r.json())).cli)()`);
    assert.equal(noExecutable.available, false);
    await setCount(5);
    await click('保存设置');
    await saved();
    const selectedOnly = await evaluate(`(async()=>{const current=await fetch('/api/dsh-pstack/config').then(r=>r.json());const r=await fetch('/api/dsh-pstack/config',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revision:current.revision,verificationCli:'codex'})});return {status:r.status,body:await r.json()}})()`);
    assert.equal(selectedOnly.status, 200, JSON.stringify(selectedOnly));
    await writeFile(reviewerPath, '#!/bin/sh\n[ "$1" = "--version" ] && [ "$#" = "1" ]\n');
    await chmod(reviewerPath, 0o755);
    await click('重新读取');
    await until(() => evaluate(`!!${codexOption} && !${codexOption}.disabled && ${field}.value==='5'`));
    record('A configured reviewer saves through full and partial updates even when its executable becomes unavailable; health still reports unavailable');
    await evaluate(`(()=>{const s=[...document.querySelectorAll('summary')].find(e=>e.textContent==='CLI 配置');if(!s.parentElement.open)s.click();return true})()`);
    await evaluate(`document.querySelector('.pstack-settings').scrollIntoView()`);
    const clip = await evaluate(`(()=>{const r=document.querySelector('.pstack-settings').getBoundingClientRect();return {x:r.left+scrollX,y:r.top+scrollY,width:r.width,height:r.height,scale:1}})()`);
    const shot = await targetPage.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip });
    await writeFile(join(output, 'settings.png'), Buffer.from(shot.data, 'base64'));
    // Supply just one offline catalogue response in this disposable profile.
    // Exercise the actual client controls without contacting a model provider.
    await evaluate(`(() => {
    const original = window.fetch
    window.fetch = async (url, init) => {
      const response = await original(url, init)
      if (!String(url).endsWith('/dsh-pstack/config') || (init?.method || 'GET') !== 'GET') return response
      window.fetch = original
      const data = await response.json()
      data.catalogue = [{ provider: 'demo', models: ['coder', 'review', 'pro'] }]
      data.annotations = { 'demo/pro': { efforts: ['high'] }, 'demo/coder': { efforts: ['high'] } }
      data.config.models['bug-fix'] = 'cli:codex'
      data.config.pools.strong = 'cli:codex,demo/coder@high,demo/review'
      return Response.json(data)
    }
  })()`);
    await click('重新读取');
    const reviewSelect = `document.querySelector('select[aria-label="评审模型或 CLI"]')`;
    await until(() => evaluate(`!!${reviewSelect}?.querySelector('option[value="demo/coder"]')`));
    await until(() => evaluate(`(() => {
    if (document.body.innerText.includes('预览版说明')) {
      Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === '继续')?.click()
      return false
    }
    if (document.body.innerText.includes('开始使用')) {
      document.querySelector('button[aria-label="关闭"]')?.click()
      return false
    }
    return true
  })()`));
    await evaluate(`(() => {
    const summary = [...document.querySelectorAll('.pstack-settings summary')].find(e => e.textContent === '模型替换')
    if (!summary.parentElement.open) summary.click()
    summary.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' })
  })()`);
    const replaceField = (name, source) => `document.querySelector('[aria-label="${name} ${source}"]')`;
    const chooseTarget = async (source, provider, model) => {
        const change = (name, value) => evaluate(`(() => {
      const select = ${replaceField(name, source)}
      select.value = ${JSON.stringify(value)}
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })()`);
        await change('替换厂商', provider);
        if (model)
            await change('替换模型', model);
        else
            assert.equal(await evaluate(`${replaceField('替换模型', source)}.disabled`), true);
        const apply = replaceField('应用替换', source);
        await until(() => evaluate(`${apply}?.disabled === false`));
        return async () => {
            await evaluate(`${apply}.click()`);
            await until(() => evaluate(`!${apply}`));
        };
    };
    assert.equal(await evaluate('document.querySelectorAll(".pstack-replace-row").length'), 3);
    const replaceCli = await chooseTarget('cli:codex', 'demo', 'coder');
    await writeFile(join(output, 'model-settings.png'), Buffer.from((await targetPage.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await replaceCli();
    assert.equal(await evaluate(`${reviewSelect}.value`), 'demo/coder');
    assert.equal(await evaluate('document.querySelectorAll(".pstack-replace-row").length'), 2);
    const replaceModel = await chooseTarget('demo/coder', 'demo', 'pro');
    await replaceModel();
    assert.equal(await evaluate(`${reviewSelect}.value`), 'demo/pro');
    assert.equal(await evaluate(`document.querySelector('select[aria-label="缺陷修复模型"]').value`), 'pro');
    const restoreCli = await chooseTarget('demo/pro', 'cli:codex');
    await restoreCli();
    assert.equal(await evaluate(`${reviewSelect}.value`), 'codex');
    assert.equal(await evaluate(`document.querySelector('select[aria-label="缺陷修复厂商"]').value`), 'cli:codex');
    await click('重新读取');
    await until(() => evaluate(`${reviewSelect}?.value === 'codex'`));
    record('Provider and model selectors replace shared CLI bindings and native routes in both directions');
    const todoAction = (action) => evaluate(`(async()=>{const r=await fetch('/api/pstack-acceptance/todo',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:${JSON.stringify(action)}})});const value=await r.json();if(!r.ok)throw new Error(value.error);return value})()`);
    const created = await todoAction('create');
    assert.equal(created.todos.filter((item) => item.status === 'in_progress').length, 1);
    assert.equal(created.todos.filter((item) => item.status === 'pending').length, 7);
    const ended = await todoAction('end');
    assert.equal(ended.todos.filter((item) => item.status === 'in_progress').length, 0);
    assert.equal(ended.todos.filter((item) => item.status === 'pending').length, 8);
    // The sidebar may paint an empty tree before its groups. Wait for the
    // requested row or its group, without collapsing an already visible row.
    const openFixture = async (title, groupTitle = '未分组') => {
        const previous = await evaluate('performance.timeOrigin');
        await targetPage.call('Page.reload');
        const leaf = (text) => `[...document.querySelectorAll('*')].find(e=>!e.children.length && e.textContent===${JSON.stringify(text)})`;
        const row = leaf(title), group = leaf(groupTitle);
        await until(() => evaluate(`performance.timeOrigin !== ${previous} && !!(${row} || ${group})`));
        await evaluate(`(()=>{const group=${group}; if (!(${row}) && group?.closest('[aria-expanded]')?.getAttribute('aria-expanded') !== 'true') group?.click();return true})()`);
        await until(() => evaluate(`!!(${row})`));
        await evaluate(`(${row}).click()`);
    };
    await openFixture('PSTACK todo lifecycle acceptance');
    await until(() => evaluate(`document.querySelector('[data-pstack-todo-plan]')?.innerText.includes('本轮已结束 · 8 项计划未完成')`));
    assert.equal(await evaluate(`document.querySelectorAll('[data-testid="todo-panel"]').length`), 1);
    await evaluate(`document.querySelector('[data-pstack-todo-header]').click()`);
    assert.equal(await evaluate(`document.querySelectorAll('[data-pstack-todo-plan] [data-status="in_progress"]').length`), 0);
    assert.equal(await evaluate(`document.querySelectorAll('[data-pstack-todo-plan] li').length`), 8);
    await writeFile(join(output, 'todo-paused.png'), Buffer.from((await targetPage.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    const completed = await todoAction('complete');
    assert.equal(completed.todos.filter((item) => item.status !== 'completed').length, 0);
    await until(() => evaluate(`document.querySelector('[data-pstack-todo-plan]')?.innerText.includes('8 已完成')`));
    assert.equal(await evaluate(`document.querySelectorAll('[data-pstack-todo-plan] [data-status="pending"], [data-pstack-todo-plan] [data-status="in_progress"]').length`), 0);
    report.todos = { created, ended, completed };
    await writeFile(join(output, 'todo-completed.png'), Buffer.from((await targetPage.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    record('Native todo_write 1 active + 7 pending ends as 8 retained unfinished plans, accurate idle UI, then manual completion yields zero active/pending');
    const trigger = 'document.querySelector("[data-pstack-mode-trigger]")';
    const toggle = 'document.querySelector("[data-pstack-mode-menu] [role=switch]")';
    const center = 'document.querySelector("[aria-label=任务中心]")';
    const stopAll = 'document.querySelector("[data-pstack-stop-all]")';
    await until(() => evaluate(`!!${trigger}`));
    assert.equal(await evaluate(`!!${stopAll}`), false);
    await evaluate(`${trigger}.click()`);
    await until(() => evaluate(`${toggle}?.disabled === false`));
    assert.equal(await evaluate(`${toggle}.getAttribute("aria-checked")`), 'false');
    await evaluate(`${toggle}.click()`);
    await until(() => evaluate(`${center}?.innerText.includes("任务与审批中心")`));
    assert.equal(await evaluate(`${center}.closest('[role=dialog]').getBoundingClientRect().width`), 430);
    const goals = await evaluate(`(async()=>{const r=await fetch('/api/dsh-pstack/goals?session=${created.id}'); return r.json()})()`);
    assert.deepEqual(goals, { goals: [] });
    assert.equal(await evaluate(`!!${stopAll}`), false);
    await writeFile(join(output, 'full-center.png'), Buffer.from((await targetPage.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await evaluate(`${toggle}.click()`);
    await until(() => evaluate(`!${center} && !${stopAll} && ${toggle}?.getAttribute("aria-checked") === 'false'`));
    record('The native composer opens the Full task center, reads the authenticated goal store and returns to Standard');
    const restored = await todoAction('restore-full');
    await openFixture('PSTACK Full acceptance');
    await until(() => evaluate(`document.body.innerText.includes('允许此任务开启 /pstack 吗？')`));
    assert.equal(await evaluate(`!!${center}`), false);
    await writeFile(join(output, 'full-approval.png'), Buffer.from((await targetPage.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await click('允许开启 /pstack');
    await until(() => evaluate(`!!${trigger} && !document.body.innerText.includes('允许此任务开启 /pstack 吗？')`));
    await evaluate(`${trigger}.click()`);
    await until(() => evaluate(`${center}?.innerText.includes('standard')`));
    const restoredGoal = await evaluate(`(async()=> (await fetch('/api/dsh-pstack/goals?session=${restored.id}').then(r=>r.json())).goals[0])()`);
    assert.equal(restoredGoal.approvals[0].actor, 'user');
    assert.equal(restoredGoal.tasks[0].mode, 'standard');
    assert.equal(restoredGoal.tasks[0].paused, true);
    record('A restored Lite upgrade is approved through the native DSH card without starting paused work');
    assert.equal(await evaluate(`/停止全部后台需求|StopAll/.test(${center}.innerText)`), false);
    await evaluate(`${trigger}.click()`);
    await until(() => evaluate(`!${center} && ${trigger}?.innerText.includes('后台 0') && ${trigger}?.getAttribute('aria-label').includes('已暂停 1') && ${stopAll}?.disabled === true`));
    assert.equal(await evaluate('document.querySelectorAll("[data-pstack-stop-all]").length'), 1);
    assert.equal(await evaluate(`${stopAll}.getBoundingClientRect().width > 0`), true);
    const dialog = 'document.querySelector(\'[role="dialog"][aria-label="暂停全部任务？"]\')';
    const requestPause = async () => {
        await click('StopAll');
        await until(() => evaluate(`${dialog}?.innerText.includes('全部未完成任务')`));
    };
    await evaluate(`${trigger}.click()`);
    await until(() => evaluate(`${center}?.innerText.includes('已暂停')`));
    assert.equal(await evaluate(`[...${center}.querySelectorAll('button')].some(b => b.textContent.trim() === '恢复' && !b.disabled)`), true);
    await click('取消整个需求');
    await until(() => evaluate(`${trigger}?.innerText.includes('后台 0') && !${stopAll}`));
    const cancelledGoal = await evaluate(`(async()=> (await fetch('/api/dsh-pstack/goals?session=${restored.id}').then(r=>r.json())).goals[0])()`);
    assert.equal(cancelledGoal.status, 'cancelled');
    record('Paused work can resume in the task center. StopAll stays visible and disabled until the last goal is cancelled');
    const running = await todoAction('running-full');
    await openFixture('PSTACK StopAll acceptance');
    await until(() => evaluate(`!${center} && ${stopAll}?.disabled === false`));
    assert.equal(await evaluate('document.querySelectorAll("[data-pstack-stop-all]").length'), 1);
    await until(() => evaluate(`${trigger}?.getAttribute('aria-label').includes('执行失败 1')`));
    for (const width of [1040, 980, 1150, 1400]) {
        await targetPage.call('Emulation.setDeviceMetricsOverride', { width, height: 1050, deviceScaleFactor: 1, mobile: false });
        await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))');
        const layout = await evaluate(`(() => {
      const trigger = ${trigger}, stop = ${stopAll}.getBoundingClientRect()
      const rect = trigger.getBoundingClientRect()
      return { status: trigger.innerText, width: rect.width, gap: stop.left - rect.right,
        offset: (rect.top + rect.bottom - stop.top - stop.bottom) / 2 }
    })()`);
        assert.match(layout.status, /后台 1.*失败 1/);
        assert.ok(layout.width > 0 && Math.abs(layout.offset) < 1 && layout.gap > 0, 'Status and StopAll must share the composer row at ' + width);
        if (width === 1040)
            await writeFile(join(output, 'full-row-narrow.png'), Buffer.from((await targetPage.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    record('Full status with a failed goal and StopAll stays on one row through window resizes');
    for (const scheme of ['dark', 'light']) {
        await targetPage.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        await evaluate("document.documentElement.style.zoom = '125%'");
        await until(() => evaluate(`(() => {
      const a = ${trigger}?.getBoundingClientRect(), b = ${stopAll}?.getBoundingClientRect()
      return matchMedia('(prefers-color-scheme: ${scheme})').matches && a?.width > 0 && b?.width > 0 &&
        b.left > a.right && a.top < b.bottom && b.top < a.bottom && b.right <= innerWidth
    })()`));
    }
    await evaluate("document.documentElement.style.removeProperty('zoom')");
    await targetPage.call('Emulation.setEmulatedMedia', { features: [] });
    record('Full controls remain visible on one row at 125% CSS zoom in light and dark system preferences');
    await writeFile(join(output, 'full-stop-all.png'), Buffer.from((await targetPage.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    const previousControl = await evaluate(`(() => {
    const rect = ${stopAll}.getBoundingClientRect()
    return [...document.querySelectorAll('button')].map(b => {
      const r = b.getBoundingClientRect()
      return { label: b.getAttribute('aria-label'), gap: rect.left - r.right,
        aligned: r.top < rect.bottom && r.bottom > rect.top && r.width > 0 }
    }).filter(b => b.aligned && b.gap >= 0).sort((a,b) => a.gap - b.gap)[0]
  })()`);
    assert.match(previousControl?.label ?? '', /发送|Send/i, 'StopAll should be directly after Send');
    await requestPause();
    const confirmButton = `[...${dialog}.querySelectorAll('button')].find(b => b.textContent.trim() === '确认全部暂停')`;
    assert.equal(await evaluate(`getComputedStyle(${confirmButton}).backgroundColor`), 'rgb(197, 48, 48)');
    await writeFile(join(output, 'full-pause-confirm.png'), Buffer.from((await targetPage.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await evaluate(`[...${dialog}.querySelectorAll('button')].find(b => b.textContent.trim() === '取消').click()`);
    await until(() => evaluate(`!${dialog} && ${stopAll}?.disabled === false`));
    await requestPause();
    await evaluate(`${dialog}.querySelector('[aria-label="关闭"]').click()`);
    await until(() => evaluate(`!${dialog} && ${stopAll}?.disabled === false`));
    const afterReject = await evaluate(`(async()=> (await fetch('/api/dsh-pstack/goals?session=${running.id}').then(r=>r.json())).goals[0])()`);
    assert.deepEqual(afterReject.tasks.map((t) => t.status), ['running', 'running']);
    record('Cancelling or closing the DSH pause dialog leaves both workers running');
    await requestPause();
    await click('确认全部暂停');
    await until(() => evaluate(`!${dialog} && ${stopAll}?.disabled === true && ${stopAll}?.getAttribute('aria-busy') === 'false' && ${trigger}?.innerText.includes('后台 0') && ${trigger}?.getAttribute('aria-label').includes('已暂停 1')`));
    const afterStop = await evaluate(`(async()=> (await fetch('/api/dsh-pstack/goals?session=${running.id}').then(r=>r.json())).goals[0])()`);
    assert.equal(afterStop.status, 'paused');
    assert.deepEqual(afterStop.tasks.map((t) => [t.status, t.paused]), [['parked', true], ['parked', true]]);
    record('StopAll sits after Send and pauses both workers only after red button confirmation');
    const native = await run(executable, ['--test', 'scripts/delegation.test.mjs', 'scripts/task-scope.test.mjs', 'scripts/todo-lifecycle.test.mjs'], { cwd: root, env, timeout: 30000 });
    await writeFile(join(output, 'native-pipeline.log'), native.stdout + native.stderr);
    record('Installed native pipeline verifies binding, quota, human confirmation and task exit with deterministic children');
    const branch = await todoAction('sidebar');
    await openFixture('PSTACK sidebar parent', 'PSTACK sidebar');
    const parentRow = `[data-row-key="session:${branch.parent}"]`;
    const childRow = `[data-row-key="session:${branch.child}"]`;
    const arrow = `document.querySelector('${parentRow} .pstack-branch')`;
    await until(() => evaluate(`${arrow}?.getAttribute('aria-expanded') === 'false'`));
    await until(() => evaluate(`document.querySelector('${childRow}[data-pstack-nested]')?.getBoundingClientRect().height === 0`));
    await evaluate(`${arrow}.click()`);
    const nested = `document.querySelector('${parentRow} + .pstack-children .pstack-child')`;
    await until(() => evaluate(`${nested}?.innerText === 'PSTACK sidebar worker'`));
    await evaluate(`${nested}.click()`);
    await until(() => evaluate(`${nested}?.getAttribute('aria-current') === 'true'`));
    await evaluate(`${arrow}.click()`);
    await until(() => evaluate(`!${nested}`));
    record('Worker is hidden at top level and opens from a collapsed parent branch');
    report.status = 'PASS';
}
catch (error) {
    report.status = 'FAIL';
    report.error = error instanceof Error ? error.message : String(error);
    process.exitCode = 1;
    console.error(error instanceof Error ? error.stack : report.error);
    if (page)
        await page.call('Page.captureScreenshot', { format: 'png' })
            .then(shot => writeFile(join(output, 'failure.png'), Buffer.from(shot.data, 'base64'))).catch(() => { });
}
finally {
    if (browser && contextId)
        await browser.call('Target.disposeBrowserContext', { browserContextId: contextId }).catch(() => { });
    page?.close();
    browser?.close();
    if (host && host.exitCode === null) {
        host.kill('SIGTERM');
        await Promise.race([new Promise(resolve => host?.once('exit', resolve)), pause(5000)]);
        if (host.exitCode === null)
            host.kill('SIGKILL');
    }
    await writeFile(join(output, 'host.log'), hostLog.replace(/token=[^\s]+/g, 'token=[REDACTED]'));
    await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2) + '\n');
    await rm(home, { recursive: true, force: true });
    console.log(`Acceptance ${report.status}: ${output}`);
}
