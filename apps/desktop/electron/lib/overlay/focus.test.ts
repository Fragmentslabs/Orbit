import { describe, expect, it } from 'vitest'
import { isEditableTextInput } from './focus'

const node = (over: Record<string, unknown>) => ({ role: 'AXTextField', subrole: null, url: null, secure: false, enabled: true, ...over }) as Parameters<typeof isEditableTextInput>[0]

describe('isEditableTextInput', () => {
  it('accepts editable text roles on both platforms', () => {
    expect(isEditableTextInput(node({}))).toBe(true)
    expect(isEditableTextInput(node({ role: 'AXTextArea' }))).toBe(true)
    expect(isEditableTextInput(node({ role: 'Edit' }))).toBe(true)
    expect(isEditableTextInput(node({ role: 'Document', subrole: 'editable' }))).toBe(true)
  })

  it('rejects secure, disabled and non-text elements', () => {
    expect(isEditableTextInput(node({ secure: true }))).toBe(false)
    expect(isEditableTextInput(node({ subrole: 'AXSecureTextField' }))).toBe(false)
    expect(isEditableTextInput(node({ enabled: false }))).toBe(false)
    expect(isEditableTextInput(node({ role: 'AXButton' }))).toBe(false)
    expect(isEditableTextInput(node({ role: 'Document', url: 'https://x.y' }))).toBe(false)
    expect(isEditableTextInput(null)).toBe(false)
  })
})
