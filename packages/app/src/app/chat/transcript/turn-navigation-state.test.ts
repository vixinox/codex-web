import { expect, it } from 'vitest'
import { closedTurnNavigation, touchTurnNavigation, turnTickWidth } from './turn-navigation-state'

it('touch navigation expands, previews and jumps on a repeated selection', () => {
  const expanded = touchTurnNavigation(closedTurnNavigation, 'first')
  expect(expanded).toEqual({ state: { expanded: true, selectedId: null } })
  const preview = touchTurnNavigation(expanded.state, 'second')
  expect(preview).toEqual({ state: { expanded: true, selectedId: 'second' } })
  expect(touchTurnNavigation(preview.state, 'second')).toEqual({
    state: closedTurnNavigation,
    jumpId: 'second',
  })
  expect(touchTurnNavigation(preview.state, 'third').jumpId).toBeUndefined()
})

it('hover tick widths form a symmetric wave and expand touch targets separately', () => {
  expect([0, 1, 2, 3, 4, 5, 6].map((index) => turnTickWidth(index, 3, false))).toEqual([
    24, 28, 36, 44, 36, 28, 24,
  ])
  expect(turnTickWidth(0, -1, true)).toBe(28)
})
