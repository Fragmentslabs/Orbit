#!/usr/bin/env node
// A stand-in for `<agent> acp`: JSON-RPC over stdio, the shapes OpenCode 2.0.28 uses.
// FAKE_ACP_SCENARIO: text | permission | hang
// FAKE_ACP_AUTH=1: session/new fails until `authenticate` ran, and the models come as a `models` state
// (Gemini and Codex style) and change with session/set_model, not as a config option.
import readline from 'node:readline'

const scenario = process.env.FAKE_ACP_SCENARIO ?? 'text'
const out = (value) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`)
const update = (sessionId, body) => out({ method: 'session/update', params: { sessionId, update: body } })
const pending = new Map()
let nextId = 1000
let cancelled = false
let model = 'm1'
const needsAuth = process.env.FAKE_ACP_AUTH === '1'
let authed = !needsAuth
const modelState = () => ({ currentModelId: model, availableModels: [{ modelId: 'm1', name: 'Model One' }, { modelId: 'm2', name: 'Model Two' }] })
const options = () => [
  { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: [{ value: 'm1', name: 'opencode/Model One' }, { value: 'm2', name: 'opencode/Model Two Free' }] },
]

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  const message = JSON.parse(line)
  if (message.id !== undefined && !message.method) return pending.get(message.id)?.(message.result)
  const { id, method, params } = message
  if (method === 'initialize') {
    return out({ id, result: { protocolVersion: 1, authMethods: [{ id: 'browser', name: 'Browser' }], agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, additionalDirectories: {} } } } })
  }
  if (method === 'authenticate') {
    if (params.methodId !== 'browser') return out({ id, error: { code: -32602, message: 'Unknown auth method' } })
    authed = true
    return out({ id, result: {} })
  }
  if (method === 'session/set_model') {
    model = params.modelId
    return out({ id, result: {} })
  }
  if (method === 'session/new') {
    if (!authed) return out({ id, error: { code: -32000, message: 'Authentication required' } })
    return out({ id, result: needsAuth ? { sessionId: 'ses_1', models: modelState() } : { sessionId: 'ses_1', configOptions: options() } })
  }
  if (method === 'session/resume') {
    if (params.sessionId === 'gone') return out({ id, error: { code: -32602, message: 'Session not found' } })
    return out({ id, result: { configOptions: options() } })
  }
  if (method === 'session/set_config_option') {
    model = params.value
    return out({ id, result: {} })
  }
  if (method === 'session/cancel') return void (cancelled = true)
  if (method === 'session/prompt') {
    const sessionId = params.sessionId
    cancelled = false
    const text = params.prompt.map((b) => b.text ?? '').join('')
    if (scenario === 'internal-error') {
      // The shape of codex-acp: the reason is on stderr, the answer is only "Internal error".
      process.stderr.write(`ERROR Unhandled error during turn: {"type":"error","error":{"message":"The 'x' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found"}}\n`)
      return out({ id, error: { code: -32603, message: 'Internal error' } })
    }
    if (scenario === 'text') {
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `echo:${text.includes('<orbit-instructions>') ? 'with-instructions' : 'plain'}` } })
      return out({ id, result: { stopReason: 'end_turn', usage: { inputTokens: 12, outputTokens: 3 } } })
    }
    if (scenario === 'permission') {
      const requestId = nextId++
      const answer = new Promise((resolve) => pending.set(requestId, resolve))
      out({ id: requestId, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: 'c1', title: 'ls', kind: 'execute', rawInput: { command: 'ls' } }, options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] } })
      const result = await answer
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `outcome:${result.outcome.outcome}:${result.outcome.optionId ?? ''}` } })
      return out({ id, result: { stopReason: 'end_turn' } })
    }
    if (scenario === 'hang') {
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'working' } })
      while (!cancelled) await new Promise((r) => setTimeout(r, 20))
      return out({ id, result: { stopReason: 'cancelled' } })
    }
  }
})
