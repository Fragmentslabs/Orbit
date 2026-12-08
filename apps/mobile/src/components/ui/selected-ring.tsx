import { View } from 'react-native'
import { withAlpha } from '~/lib/theme-tokens'

/**
 * Ghost outline for the selected row of a picker (the desktop's `ring-primary/35`).
 * Absolutely positioned and inset, so it needs no change to the row's own layout;
 * the row keeps its faint primary fill and the check on the right.
 */
export function SelectedRing({ color, radius = 8 }: { color: string; radius?: number }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 2,
        bottom: 2,
        left: 2,
        right: 2,
        borderRadius: radius,
        borderWidth: 1,
        borderColor: withAlpha(color, 0.35),
      }}
    />
  )
}
