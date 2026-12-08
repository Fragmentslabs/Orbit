/**
 * Protocol shared between the Orbit desktop WebSocket server and the companion app
 * (mobile/web) and the paired desktops. The types live in ./companion/*, one file per
 * domain; this file keeps the public path (`@shared/companion`) the importers use.
 */

export * from './companion/agents'
export * from './companion/analytics'
export * from './companion/call'
export * from './companion/events'
export * from './companion/folders'
export * from './companion/fragments'
export * from './companion/git'
export * from './companion/handshake'
export * from './companion/memory'
export * from './companion/pipeline'
export * from './companion/plan'
export * from './companion/protocol'
export * from './companion/routines'
export * from './companion/sessions'
export * from './companion/settings'
export * from './companion/sources'
export * from './companion/voice'
