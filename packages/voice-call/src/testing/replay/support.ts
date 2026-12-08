import { AmplitudeVad } from './amplitude-vad'
import { OracleStt } from './oracle-stt'
import type { ReplayDeps } from './run-clip'

/** Dependencies of a replay with the oracle recogniser and the amplitude detector. */
export function oracleDeps(overrides: Partial<ReplayDeps> = {}): ReplayDeps {
  return {
    createStt: ({ timeline, clock }) => new OracleStt({ timeline, clock }),
    createVad: () => new AmplitudeVad(),
    ...overrides,
  }
}
