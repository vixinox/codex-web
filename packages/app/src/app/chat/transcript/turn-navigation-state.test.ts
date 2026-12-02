import { expect, it } from 'vitest'
import { closedTurnNavigation, touchTurnNavigation } from './turn-navigation-state'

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
