/**
 * A popover that owns a dialog (a model selector opened from inside it) must not close while the
 * dialog is up: a click in the dialog is an "outside press" for the popover, which would unmount
 * the dialog with it. The owner of the popover ignores the close request while the lock is held.
 */
let held = 0

export function holdPopoverOpen(on: boolean) {
  held = Math.max(0, held + (on ? 1 : -1))
}

export function popoverHeld() {
  return held > 0
}
