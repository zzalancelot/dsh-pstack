// Generated from scripts/acceptance-cdp.mts by npm run build:tools.
export const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));
export async function until(fn, timeout = 25000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        const value = await fn();
        if (value)
            return value;
        await pause(150);
    }
    throw new Error('Acceptance wait timed out');
}
export async function connect(url) {
    const ws = new WebSocket(url), pending = new Map();
    let id = 0;
    const listeners = new Map();
    ws.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        if (message.id) {
            const waiter = pending.get(message.id);
            if (!waiter)
                return;
            pending.delete(message.id);
            clearTimeout(waiter.timeout);
            if (message.error)
                waiter.reject(new Error(JSON.stringify(message.error)));
            else
                waiter.resolve(message.result);
        }
        else
            listeners.get(message.method)?.(message.params);
    });
    await new Promise((resolve, reject) => {
        ws.addEventListener('open', () => resolve(), { once: true });
        ws.addEventListener('error', reject, { once: true });
    });
    return {
        on: (name, fn) => listeners.set(name, fn),
        close: () => ws.close(),
        call(method, params = {}) {
            return new Promise((resolve, reject) => {
                const key = ++id, timeout = setTimeout(() => {
                    pending.delete(key);
                    reject(new Error(`CDP timeout: ${method}`));
                }, 30000);
                pending.set(key, { resolve, reject, timeout });
                ws.send(JSON.stringify({ id: key, method, params }));
            });
        }
    };
}
