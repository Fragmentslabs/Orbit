import { describe, expect, it } from 'vitest'
import type { McpServerConfig, McpServerStatus } from '@shared/mcp'
import { INTEGRATION_CATALOG, buildIntegrationServer, integrationView, integrationViews } from '@shared/integrations'

const notion = INTEGRATION_CATALOG.find((m) => m.slug === 'notion')!

function status(over: Partial<Omit<McpServerStatus, 'config'>> & { config?: Partial<McpServerConfig> }): McpServerStatus {
  return {
    state: 'connected',
    toolNames: [],
    ...over,
    config: { name: 'notion', type: 'http', url: notion.url, ...over.config },
  }
}

describe('integration catalog', () => {
  it('has unique slugs and valid http URLs', () => {
    const slugs = INTEGRATION_CATALOG.map((m) => m.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const m of INTEGRATION_CATALOG) expect(() => new URL(m.url)).not.toThrow()
  })

  it('every slug is a safe server name', () => {
    for (const m of INTEGRATION_CATALOG) expect(m.slug).toMatch(/^[a-z0-9_-]{1,40}$/)
  })
})

describe('integrationView', () => {
  it('is available when nothing is saved', () => {
    expect(integrationView(notion, []).state).toBe('available')
    expect(integrationViews([]).every((v) => v.state === 'available')).toBe(true)
  })

  it('recognizes a hand-made server by URL, even with another name or a trailing slash', () => {
    const v = integrationView(notion, [status({ config: { name: 'my-notion', url: `${notion.url}/` }, toolNames: ['a', 'b'] })])
    expect(v.state).toBe('connected')
    expect(v.serverName).toBe('my-notion')
    expect(v.toolCount).toBe(2)
  })

  it('maps connection states', () => {
    expect(integrationView(notion, [status({ state: 'connecting' })]).state).toBe('connecting')
    expect(integrationView(notion, [status({ state: 'unauthorized' })]).state).toBe('needs-login')
    expect(integrationView(notion, [status({ state: 'error', error: 'boom' })])).toMatchObject({ state: 'error', error: 'boom' })
    expect(integrationView(notion, [status({ config: { enabled: false } })]).state).toBe('disabled')
  })
})

describe('buildIntegrationServer', () => {
  it('saves an enabled http server that asks before acting', () => {
    expect(buildIntegrationServer(notion)).toEqual({ name: 'notion', type: 'http', url: notion.url, enabled: true, permissionMode: 'ask' })
  })
})
