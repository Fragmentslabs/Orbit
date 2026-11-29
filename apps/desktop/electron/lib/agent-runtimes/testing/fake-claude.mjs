#!/usr/bin/env node
// A stand-in for `claude --print --input-format stream-json --output-format stream-json`.
// FAKE_CLAUDE_SCENARIO: text | approve-bash | hang. It follows the shapes of Claude Code 2.1.317.
import readline from 'node:readline'

const scenario = process.env.FAKE_CLAUDE_SCENARIO ?? 'text'
const args = process.argv.slice(2)
const resumeAt = args.indexOf('--resume')
if (resumeAt >= 0 && args[resumeAt + 1] === 'missing-session') {
  process.stderr.write('No conversation found with session ID: missing-session\n')
  process.exit(1)
}
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`)
const sessionId = args[args.indexOf('--session-id') + 1] ?? args[resumeAt + 1] ?? 'fake'
const waiting = new Map()
let interrupted = false

const delta = (index, text) => out({ type: 'stream_event', parent_tool_use_id: null, session_id: sessionId, event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } } })
const result = (extra = {}) => out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 }, ...extra })

async function turn() {
  if (scenario === 'text') {
    out({ type: 'stream_event', parent_tool_use_id: null, session_id: sessionId, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } })
    delta(0, 'Hello ')
    delta(0, 'there.')
    out({ type: 'assistant', parent_tool_use_id: null, session_id: sessionId, message: { role: 'assistant', content: [{ type: 'text', text: 'Hello there.' }] } })
    return result()
  }
  if (scenario === 'approve-bash') {
    const requestId = 'perm-1'
    const answer = new Promise((resolve) => waiting.set(requestId, resolve))
    out({ type: 'control_request', request_id: requestId, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls -la' }, tool_use_id: 'tu_1' } })
    const verdict = await answer
    if (verdict.behavior === 'allow') {
      out({ type: 'assistant', parent_tool_use_id: null, session_id: sessionId, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'Bash', input: { command: 'ls -la' } }] } })
      out({ type: 'user', parent_tool_use_id: null, session_id: sessionId, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'a.txt' }] } })
      delta(0, 'It ran.')
    } else {
      delta(0, `Denied: ${verdict.message}`)
    }
    return result()
  }
  if (scenario === 'hang') {
    delta(0, 'working…')
    await new Promise((resolve) => {
      const timer = setInterval(() => {
        if (interrupted) {
          clearInterval(timer)
          resolve()
        }
      }, 20)
    })
    return result({ subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted' })
  }
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line)
  if (message.type === 'control_request') {
    if (message.request.subtype === 'interrupt') interrupted = true
    const answers = {
      get_usage: { subscription_type: 'pro', rate_limits_available: true, rate_limits: { five_hour: { utilization: 8, resets_at: '2099-01-01T05:00:00+00:00' }, seven_day: { utilization: 17.25, resets_at: '2099-01-06T00:00:00+00:00' }, seven_day_opus: null } },
      get_context_usage: { maxTokens: 1000000 },
    }
    return out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: answers[message.request.subtype] ?? {} } })
  }
  if (message.type === 'control_response') return waiting.get(message.response.request_id)?.(message.response.response)
  if (message.type === 'user') void turn()
})
