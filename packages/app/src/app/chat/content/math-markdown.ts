type MathMarkdown = { text: string; prose: string; complete: boolean }

/** Normalize model math delimiters before Markdown consumes backslash escapes.
 * Code stays literal; prose excludes math so streaming Markdown checks do not
 * mistake TeX subscripts, stars and brackets for unfinished Markdown.
 */
export function analyzeMathMarkdown(source: string): MathMarkdown {
  let text = ''
  let prose = ''
  let complete = true
  for (let index = 0; index < source.length;) {
    const codeEnd = findCodeEnd(source, index)
    if (codeEnd > index) {
      const code = source.slice(index, codeEnd)
      text += code
      prose += code
      index = codeEnd
      continue
    }
    const slash = source[index] === '\\'
    const opener =
      slash && (source[index + 1] === '(' || source[index + 1] === '[')
        ? source.slice(index, index + 2)
        : source[index] === '$' && source[index - 1] !== '$'
          ? source[index + 1] === '$'
            ? '$$'
            : '$'
          : null
    if (opener && (opener !== '$' || !/\s/.test(source[index + 1] ?? ' '))) {
      const closer = opener === '\\(' ? '\\)' : opener === '\\[' ? '\\]' : opener
      const end = findMathEnd(source, index + opener.length, closer)
      if (end !== -1) {
        const value = source.slice(index + opener.length, end)
        const display = opener === '\\['
        text += slash
          ? display
            ? `\n$$\n${value.trim()}\n$$\n`
            : `$${value}$`
          : source.slice(index, end + closer.length)
        prose += ' '.repeat(end + closer.length - index)
        index = end + closer.length
        continue
      }
      // An unpaired amount is ordinary currency, including "$5 and $10".
      if (opener === '$' && /\d/.test(source[index + 1] ?? '')) {
        text += '\\$'
        prose += '$'
        index++
        continue
      }
      complete = false
      // At turn end an unfinished expression remains readable source, never an
      // error or an implicitly completed formula that changes the model output.
      text += escapeMarkdown(source.slice(index))
      break
    }
    const length = slash ? Math.min(2, source.length - index) : 1
    const literal = source.slice(index, index + length)
    text += literal
    prose += literal
    index += length
  }
  return { text, prose, complete }
}

function findMathEnd(source: string, start: number, closer: string) {
  for (let index = start; index < source.length; index++) {
    if (source.startsWith(closer, index)) {
      if (closer === '$') {
        if (/\d/.test(source[index + 1] ?? '')) return -1
        if (source[index + 1] === '$' || /\s/.test(source[index - 1] ?? ' ')) return -1
      }
      return index
    }
    if (source[index] === '\\') index++
    if (closer === '$' && source[index] === '\n') return -1
  }
  return -1
}

function findCodeEnd(source: string, index: number) {
  if (index === 0 || source[index - 1] === '\n') {
    const line = source.slice(index).match(/^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n|$)/)
    if (line) {
      const marker = line[1][0]
      const closing = new RegExp(`^ {0,3}${marker}{${line[1].length},}[ \\t]*\\r?$`, 'gm')
      closing.lastIndex = index + line[0].length
      const match = closing.exec(source)
      return match ? match.index + match[0].length : source.length
    }
    if (/^(?: {4}|\t)/.test(source.slice(index))) {
      const end = source.indexOf('\n', index)
      return end === -1 ? source.length : end + 1
    }
  }
  if (source[index] !== '`') return index
  const marker = source.slice(index).match(/^`+/)?.[0] ?? '`'
  let end = source.indexOf(marker, index + marker.length)
  while (end !== -1) {
    if (source[end - 1] !== '`' && source[end + marker.length] !== '`') return end + marker.length
    end = source.indexOf(marker, end + marker.length)
  }
  return index + marker.length
}

function escapeMarkdown(value: string) {
  return value.replace(/[\\`*_[\]$<>]/g, '\\$&')
}
