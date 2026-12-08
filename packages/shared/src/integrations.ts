/**
 * Integrations: a curated catalog of well-known apps, each one an MCP server.
 *
 * An integration owns no connection of its own. Connecting one writes an ordinary
 * `McpServerConfig` (named after the slug) through the same `mcp:save` / `mcp:auth` path as
 * a server added by hand, and the card derives its state from `McpServerStatus`. So there is a
 * single place where connections live, and a server the person already had set up by URL shows
 * up as connected instead of being duplicated.
 *
 * The catalog is closed: an entry gets in by a change to this file, never at runtime.
 * Only remote (http) servers are listed; local processes (stdio) need a runtime on the machine
 * and are left for later.
 */
import type { McpServerConfig, McpServerStatus } from './mcp'

export type IntegrationCategory = 'productivity' | 'coding' | 'design'

/** How the person gets access once the server is saved. */
export type IntegrationAuth =
  /** Browser sign-in, handled by Orbit's existing MCP OAuth flow. */
  | { kind: 'oauth' }
  /** A desktop app that must be open and have its MCP server turned on; Orbit can't do that for the person. */
  | { kind: 'local'; steps: string[]; docsUrl?: string }

export interface IntegrationManifest {
  /** Unique, and the name of the MCP server it creates (so the tool prefix is `<slug>_`). */
  slug: string
  name: string
  /** One line, in English; the UI may translate it through `mcp.integrations.catalog.<slug>`. */
  tagline: string
  category: IntegrationCategory
  /** Streamable HTTP endpoint. */
  url: string
  auth: IntegrationAuth
  /** Provider docs, shown in the detail. */
  docsUrl?: string
  /** Prompts that make sense once connected; translated through `mcp.integrations.catalog.<slug>Prompts`. */
  prompts?: string[]
}

export const INTEGRATION_CATALOG: readonly IntegrationManifest[] = [
  {
    slug: 'notion',
    name: 'Notion',
    tagline: 'Search, read and write pages and databases',
    category: 'productivity',
    url: 'https://mcp.notion.com/mcp',
    auth: { kind: 'oauth' },
    docsUrl: 'https://developers.notion.com/docs/mcp',
    prompts: ['Summarize the pages edited this week', 'Create a meeting page from these notes'],
  },
  {
    slug: 'linear',
    name: 'Linear',
    tagline: 'Find, create and update issues and projects',
    category: 'productivity',
    url: 'https://mcp.linear.app/mcp',
    auth: { kind: 'oauth' },
    docsUrl: 'https://linear.app/docs/mcp',
    prompts: ['Which issues are assigned to me?', 'Create an issue for this bug with the steps to reproduce'],
  },
  {
    slug: 'supabase',
    name: 'Supabase',
    tagline: 'Inspect projects, tables and logs',
    category: 'coding',
    url: 'https://mcp.supabase.com/mcp',
    auth: { kind: 'oauth' },
    docsUrl: 'https://supabase.com/docs/guides/getting-started/mcp',
    prompts: ['List the tables in my project', 'Show the errors in the logs from the last hour'],
  },
  {
    slug: 'figma-desktop',
    name: 'Figma (desktop app)',
    tagline: 'Read layout, variables and screenshots from the open file',
    category: 'design',
    url: 'http://127.0.0.1:3845/mcp',
    auth: {
      kind: 'local',
      steps: [
        'Open the Figma desktop app and sign in. The server needs a Dev or Full seat on a paid plan.',
        'Open a design file from a team project, not from Drafts.',
        'Turn on "Enable desktop MCP server" from the command palette.',
        'Keep Figma open while the agent uses it.',
      ],
      docsUrl: 'https://developers.figma.com/docs/figma-mcp-server/local-server-installation/',
    },
    docsUrl: 'https://developers.figma.com/docs/figma-mcp-server/',
    prompts: ['Build a component from the selected frame', 'List the color variables in this file'],
  },
]

export type IntegrationState =
  | 'available'
  | 'connecting'
  | 'connected'
  /** Saved, but the browser sign-in is missing or expired. */
  | 'needs-login'
  | 'error'
  | 'disabled'

export interface IntegrationView {
  manifest: IntegrationManifest
  state: IntegrationState
  /** Present once connected. */
  toolCount: number
  error?: string
  /** The saved server this card maps to, if any. */
  serverName?: string
}

function sameUrl(a: string | undefined, b: string): boolean {
  if (!a) return false
  const strip = (u: string) => u.trim().replace(/\/+$/, '').toLowerCase()
  return strip(a) === strip(b)
}

/** The saved server that stands for this integration: by URL first (a hand-made one counts), then by slug. */
export function findIntegrationServer(
  manifest: IntegrationManifest,
  statuses: readonly McpServerStatus[],
): McpServerStatus | undefined {
  return (
    statuses.find((s) => s.config.type === 'http' && sameUrl(s.config.url, manifest.url)) ??
    statuses.find((s) => s.config.name === manifest.slug)
  )
}

export function integrationView(manifest: IntegrationManifest, statuses: readonly McpServerStatus[]): IntegrationView {
  const server = findIntegrationServer(manifest, statuses)
  if (!server) return { manifest, state: 'available', toolCount: 0 }
  const base = { manifest, serverName: server.config.name, toolCount: server.toolNames.length }
  if (server.config.enabled === false || server.state === 'disabled') return { ...base, state: 'disabled' }
  if (server.state === 'connected') return { ...base, state: 'connected' }
  if (server.state === 'connecting') return { ...base, state: 'connecting' }
  if (server.state === 'unauthorized' || (server.usesOAuth && server.authorized === false)) {
    return { ...base, state: 'needs-login' }
  }
  return { ...base, state: 'error', error: server.error }
}

export function integrationViews(statuses: readonly McpServerStatus[]): IntegrationView[] {
  return INTEGRATION_CATALOG.map((m) => integrationView(m, statuses))
}

/**
 * The server entry connecting an integration saves. Tools that change things start by asking:
 * the person widens it from the server's own permission setting, not the catalog.
 */
export function buildIntegrationServer(manifest: IntegrationManifest): McpServerConfig {
  return { name: manifest.slug, type: 'http', url: manifest.url, enabled: true, permissionMode: 'ask' }
}
