export type TurnNavigationState = { expanded: boolean; selectedId: string | null }
export const closedTurnNavigation: TurnNavigationState = { expanded: false, selectedId: null }

export function touchTurnNavigation(
  state: TurnNavigationState,
  id: string | null,
): {
  state: TurnNavigationState
  jumpId?: string
} {
  if (!state.expanded) return { state: { expanded: true, selectedId: null } }
  if (!id) return { state }
  if (state.selectedId === id) return { state: closedTurnNavigation, jumpId: id }
  return { state: { expanded: true, selectedId: id } }
}

export function turnTickWidth(index: number, selected: number) {
  if (index === selected) return 48
  if (selected < 0) return 12
  const distance = Math.abs(index - selected)
  return distance === 1 ? 36 : distance === 2 ? 28 : 12
}
