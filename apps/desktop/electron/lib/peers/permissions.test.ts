import { describe, expect, it } from 'vitest'
import { TOOLS_REQUEST_TYPES } from '@shared/tools-remote'
import { DESIGN_REQUEST_TYPES } from '@shared/design-remote'
import { MOTION_CONTROL_REQUEST_TYPES, MOTION_VIEW_REQUEST_TYPES } from '@shared/motion-remote'
import { classifyDesktopRequest, desktopMayRequest, isDesktopOnlyRequest } from './permissions'

const grants = (over: Partial<{ control: boolean; send: boolean; files: boolean }> = {}) => ({ control: false, send: false, files: false, ...over })

describe('the Tools screen requests', () => {
  it('are control-only, desktop-only requests', () => {
    for (const type of TOOLS_REQUEST_TYPES) {
      expect(classifyDesktopRequest(type)).toBe('control')
      expect(isDesktopOnlyRequest(type)).toBe(true)
      expect(desktopMayRequest(type, grants({ control: true }))).toBe(true)
      expect(desktopMayRequest(type, grants({ send: true, files: true }))).toBe(false)
      expect(desktopMayRequest(type, grants())).toBe(false)
    }
  })

  it('do not leak into the phone path or widen the other classes', () => {
    expect(isDesktopOnlyRequest('memory:list')).toBe(false)
    expect(isDesktopOnlyRequest('tools:select')).toBe(false)
    expect(classifyDesktopRequest('messages:get')).toBe('view')
  })
})

describe('the design canvas edit requests', () => {
  it('are control-only, desktop-only requests (reading a canvas stays a view)', () => {
    for (const type of DESIGN_REQUEST_TYPES) {
      expect(classifyDesktopRequest(type)).toBe('control')
      expect(isDesktopOnlyRequest(type)).toBe(true)
      expect(desktopMayRequest(type, grants({ control: true }))).toBe(true)
      expect(desktopMayRequest(type, grants({ send: true, files: true }))).toBe(false)
      expect(desktopMayRequest(type, grants())).toBe(false)
    }
    expect(classifyDesktopRequest('design:board')).toBe('view')
  })
})

describe('the motion requests', () => {
  it('measuring the layers is a view; rendering and saving the project are control-only', () => {
    for (const type of MOTION_VIEW_REQUEST_TYPES) {
      expect(classifyDesktopRequest(type)).toBe('view')
      expect(isDesktopOnlyRequest(type)).toBe(true)
      expect(desktopMayRequest(type, grants())).toBe(true)
    }
    for (const type of MOTION_CONTROL_REQUEST_TYPES) {
      expect(classifyDesktopRequest(type)).toBe('control')
      expect(isDesktopOnlyRequest(type)).toBe(true)
      expect(desktopMayRequest(type, grants({ control: true }))).toBe(true)
      expect(desktopMayRequest(type, grants({ send: true, files: true }))).toBe(false)
    }
  })
})
