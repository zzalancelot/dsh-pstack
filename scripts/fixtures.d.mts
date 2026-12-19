// Shapes at the untyped DSH test boundary. A fixture may add or replace
// arbitrary host services, callbacks and response properties during a test.
export interface Fixture {
  [field: string]: any
}
export interface SkillProvider {
  list(): Promise<{name: string}[]>
  get(entry: {name: string}): Promise<{content: string}>
}
export interface SessionEvent {
  type: string
  data: Fixture
  seq?: number
}
export interface ToolSpec extends Fixture {
  name: string
}
export type Cleanup = () => void | Promise<void>
export type Hook = (...args: unknown[]) => unknown
export type TestContext = import('node:test').TestContext
export type HttpRequest = import('node:http').IncomingMessage
export type HttpResponse = import('node:http').ServerResponse
