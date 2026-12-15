import { getComputerDriver, isComputerAvailable } from '../computer'
import { normalizeRole } from '../computer/format'
import type { AxNode } from '../computer/types'
import { frontmostForeignApp } from './selection'

const TEXT_ROLES = new Set(['AXTextField', 'AXTextArea', 'AXComboBox', 'AXSearchField'])

/**
 * Is the focused element an editable text field the person can type into? Pure, so the
 * rule is testable without a driver. Secure (password) fields never count — the
 * overlay must not even hint at them.
 */
export function isEditableTextInput(node: Pick<AxNode, 'role' | 'subrole' | 'url' | 'secure' | 'enabled'> | null | undefined): boolean {
  if (!node || node.secure || node.enabled === false) return false
  if (node.subrole === 'AXSecureTextField') return false
  return TEXT_ROLES.has(normalizeRole(node))
}

/**
 * Reads only the ROLE of the focused element of the app behind the panel (op `focused`):
 * no value, no title — the text itself is never touched here.
 */
export async function focusedInTextInput(): Promise<boolean> {
  if (!isComputerAvailable()) return false
  try {
    const front = await frontmostForeignApp()
    if (!front) return false
    const result = await getComputerDriver().act({ op: 'focused', pid: front.pid })
    return isEditableTextInput(result.node)
  } catch {
    return false
  }
}
