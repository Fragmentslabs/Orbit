import type { ConnectedClient } from './client'

/** Every socket connected to the companion server (phones and paired desktops), authenticated or not. */
export const clients = new Set<ConnectedClient>()
