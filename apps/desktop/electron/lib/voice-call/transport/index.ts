import { CompanionCallHub } from './companion-call-hub'
import { getCallSessionFactory } from './call-session-factory'

export { CompanionCallHub, isCallRequest } from './companion-call-hub'
export type { CallPeerIo, CallRequest } from './companion-call-hub'
export { CompanionCallTransport } from './companion-call-transport'
export { getCallSessionFactory, isRealtimeCallAvailable, setCallSessionFactory } from './call-session-factory'
export type { CallSessionFactory, CallStartOptions } from './call-session-factory'

/** The companion server's calls. Full duplex stays off until the phone can cancel echo. */
export const companionCallHub = new CompanionCallHub({ getFactory: getCallSessionFactory })
