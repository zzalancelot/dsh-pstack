import type * as API from '../../../src/host/exit-mode.mjs'
export { EXIT_INSTRUCTION, BILLION_CONTEXT_RULE } from '../../../src/host/exit-mode.mjs'
export function registerExitCommand(ctx: object, options: Parameters<typeof API.registerExitCommand>[1]): ReturnType<typeof API.registerExitCommand>
