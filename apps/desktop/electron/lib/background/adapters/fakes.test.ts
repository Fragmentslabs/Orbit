import { describeNotifierContract } from '../contract/notifier.contract'
import { describeRunnerContract } from '../contract/runner.contract'
import { describeStoreContract } from '../contract/store.contract'
import { MemoryTaskStore, RecordingNotifier, ScriptedShellRunner } from './fakes'

describeStoreContract('memory', () => new MemoryTaskStore())
describeNotifierContract('recording', () => new RecordingNotifier())
describeRunnerContract('scripted shell', () => ({
  runner: new ScriptedShellRunner(),
  succeeds: { kind: 'shell' as const, command: 'ok', cwd: '/' },
  fails: { kind: 'shell' as const, command: 'fail', cwd: '/' },
  hangs: { kind: 'shell' as const, command: 'hang', cwd: '/' },
}))
