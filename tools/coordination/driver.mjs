import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// The caller snapshots the workspace and derives the next prompt while
// the observer keeps the original CLI alive at a settled stage.
export function connect(home, child) {
  let turn = 0
  const send = value => {
    const path = join(home, 'request-' + (turn + 1) + '.json')
    writeFileSync(path + '.tmp', JSON.stringify(value), { flag: 'wx' })
    renameSync(path + '.tmp', path)
  }
  return {
    async ask(prompt) {
      if (turn === 0) child.stdin.end(prompt)
      else send({ prompt })
      const reply = join(home, 'response-' + (++turn) + '.json')
      while (!existsSync(reply)) {
        if (child.exitCode !== null || child.signalCode) throw Error('DSH exited before delivery')
        await delay(200)
      }
      return JSON.parse(readFileSync(reply, 'utf8'))
    },
    finish() { send({ done: true }) },
  }
}
