// Direct path writers are grantable in Full. Patch and shell stay native-only.
export const scopeBoundary='文件超出当前会话分配的模块范围。'
export const writers: ReadonlySet<string> = new Set(['write','edit','write_file','edit_file'])
export const fileWriter = (name: string) => writers.has(name) || name === 'apply_patch'
export const shellWriter = (name: string) => name === 'bash' || name === 'shell'
