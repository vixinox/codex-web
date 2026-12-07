import { describe, expect, it } from 'vitest'
import { analyzeMathMarkdown } from './math-markdown'

describe('math Markdown input', () => {
  it('normalizes model delimiters without changing dollar math or TeX content', () => {
    const result = analyzeMathMarkdown(
      String.raw`Inline \(x_i^2 + \frac{1}{2}\), $y$ and \[\sum_{i=1}^n x_i\]`,
    )
    expect(result.text).toBe(
      String.raw`Inline $x_i^2 + \frac{1}{2}$, $y$ and ` +
        '\n$$\n' +
        String.raw`\sum_{i=1}^n x_i` +
        '\n$$\n',
    )
    expect(result.complete).toBe(true)
    expect(result.prose).not.toContain('x_i')
  })

  it('leaves inline, fenced and indented code and escaped delimiters literal', () => {
    const source =
      '`\\(x\\)` and ``$y$``\n\n~~~tex\n\\[x\\]\n~~~\n\n    $code$\n\\\\(literal\\\\) and \\$5'
    expect(analyzeMathMarkdown(source).text).toBe(source)
    expect(analyzeMathMarkdown(source).complete).toBe(true)
  })

  it('keeps ordinary currency literal alongside math', () => {
    expect(analyzeMathMarkdown('Prices $5 and $10, formula $x + 2$.').text).toBe(
      'Prices \\$5 and \\$10, formula $x + 2$.',
    )
    expect(analyzeMathMarkdown('It costs $2.50 or $3.00.').complete).toBe(true)
    expect(analyzeMathMarkdown('$2 + 2$').text).toBe('$2 + 2$')
  })

  it('keeps incomplete math out of streaming blocks and preserves its source at completion', () => {
    for (const source of [String.raw`\(x_i`, String.raw`\[\frac{1}{2}`, '$$\nx_i\n\n+ y', '$x_i']) {
      const result = analyzeMathMarkdown(source)
      expect(result.complete).toBe(false)
      expect(result.prose).toBe('')
      expect(result.text.replace(/\\([\\`*_[\]$<>])/g, '$1')).toBe(source)
    }
  })
})
