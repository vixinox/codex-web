import type { ITheme } from '@xterm/xterm'

export function terminalTheme(root: HTMLElement): ITheme {
  const colors = getComputedStyle(root)
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const value = (name: string, fallback: string) => {
    const color = colors.getPropertyValue(`--app-${name}`).trim() || fallback
    if (!context) return fallback
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = fallback
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
    const pixel = context.getImageData(0, 0, 1, 1).data
    return `#${[pixel[0], pixel[1], pixel[2]].map((channel) => (channel ?? 0).toString(16).padStart(2, '0')).join('')}`
  }
  const dark = root.classList.contains('dark')
  return {
    background: value('surface', dark ? '#202020' : '#ffffff'),
    foreground: value('text', dark ? '#e5e5e5' : '#202020'),
    cursor: value('text', dark ? '#e5e5e5' : '#202020'),
    selectionBackground: value('selected', dark ? '#454545' : '#d9e6f2'),
    black: dark ? '#252525' : '#333333',
    brightBlack: dark ? '#777777' : '#777777',
    red: dark ? '#e88989' : '#a52a2a',
    brightRed: dark ? '#ffadad' : '#c43a3a',
    green: dark ? '#a6c98c' : '#34752c',
    brightGreen: dark ? '#c3e4ab' : '#448f39',
    yellow: dark ? '#d9c483' : '#856700',
    brightYellow: dark ? '#f2dfa2' : '#9c7a00',
    blue: dark ? '#8fb3df' : '#275d9e',
    brightBlue: dark ? '#b3d1f5' : '#3377bd',
    magenta: dark ? '#c5a1d9' : '#855099',
    brightMagenta: dark ? '#e0bef3' : '#a464b8',
    cyan: dark ? '#8ec8ca' : '#197578',
    brightCyan: dark ? '#ace6e8' : '#248c90',
    white: dark ? '#cccccc' : '#bbbbbb',
    brightWhite: dark ? '#ffffff' : '#eeeeee',
  }
}
