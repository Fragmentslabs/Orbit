/**
 * Tools of Computer Use: the only ones whose permission request ALSO appears in the "Orbit is
 * controlling" band at the top of the screen (they act on other apps, so the person answers
 * without going back to Orbit). Every other tool is asked in the chat only.
 */
export const isComputerTool = (name: string): boolean => name.startsWith('cu_') || name === 'computer_task'
