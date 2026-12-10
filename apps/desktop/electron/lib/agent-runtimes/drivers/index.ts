import { registerRuntimeDriver } from '../registry'
import { claudeCodeDriver } from './claude-code'
import { codexDriver } from './codex'
import { geminiDriver } from './gemini'
import { grokDriver } from './grok'
import { museDriver } from './muse'
import { openCodeDriver } from './opencode'

/** The drivers that ship with Orbit. A new CLI is one more line here. */
export function registerBuiltInRuntimeDrivers(): void {
  registerRuntimeDriver(claudeCodeDriver)
  registerRuntimeDriver(openCodeDriver)
  registerRuntimeDriver(codexDriver)
  registerRuntimeDriver(geminiDriver)
  registerRuntimeDriver(grokDriver)
  registerRuntimeDriver(museDriver)
}
