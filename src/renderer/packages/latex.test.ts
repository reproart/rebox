import { describe, expect, it } from 'vitest'
import { processLaTeX } from './latex'

describe('processLaTeX', () => {
  const complexFormula = '\\hat{f}(\\xi) = \\int_{-\\infty}^{\\infty} f(x)\\, e^{-2\\pi ix\\xi} \\,dx'
  const simpleExpression = '1 + 2 = 3'

  describe('inline LaTeX with $ delimiters', () => {
    it('should process complex formula', () => {
      const input = `$${complexFormula}$`
      const result = processLaTeX(input)
      expect(result).toBe(input)
    })

    it('should process expression starting with number', () => {
      const input = `$${simpleExpression}$`
      const result = processLaTeX(input)
      expect(result).toBe(input)
    })
  })

  describe('inline LaTeX with \\( \\) delimiters', () => {
    it('should convert complex formula to $ delimiters', () => {
      const input = `\\(${complexFormula}\\)`
      const expected = `$${complexFormula}$`
      const result = processLaTeX(input)
      expect(result).toBe(expected)
    })

    it('should convert expression starting with number to $ delimiters', () => {
      const input = `\\(${simpleExpression}\\)`
      const expected = `$${simpleExpression}$`
      const result = processLaTeX(input)
      expect(result).toBe(expected)
    })
  })

  describe('block LaTeX with $$ delimiters', () => {
    it('should process complex formula', () => {
      const input = `
$$
${complexFormula}
$$
`
      const result = processLaTeX(input)
      expect(result).toBe(input)
    })

    it('should process expression starting with number', () => {
      const input = `
$$
${simpleExpression}
$$
      `
      const result = processLaTeX(input)
      expect(result).toBe(input)
    })
  })

  describe('block LaTeX with \\[ \\] delimiters', () => {
    it('should convert complex formula to $$ delimiters', () => {
      const input = `
\\[
${complexFormula}
\\]
`
      const expected = `
$$
${complexFormula}
$$
`
      const result = processLaTeX(input)
      expect(result).toBe(expected)
    })

    it('should convert expression starting with number to $$ delimiters', () => {
      const input = `
\\[
${simpleExpression}
\\]
      `
      const expected = `
$$
${simpleExpression}
$$
      `
      const result = processLaTeX(input)
      expect(result).toBe(expected)
    })
  })

  describe('dollar signs that are not formulas', () => {
    it('escapes both prices of a range, so they are not one formula', () => {
      expect(processLaTeX('| Цена API | $0.04–0.06 вход / $0.30–0.36 выход за 1M |')).toBe(
        '| Цена API | \\$0.04–0.06 вход / \\$0.30–0.36 выход за 1M |'
      )
    })

    it('escapes prices and currency codes', () => {
      expect(processLaTeX('It costs $5 and $10 in total')).toBe('It costs \\$5 and \\$10 in total')
      expect(processLaTeX('US$ and $USD are named')).toBe('US\\$ and \\$USD are named')
    })

    it('keeps formulas next to prices', () => {
      expect(processLaTeX('The price is $5 and $x^2$ grows')).toBe('The price is \\$5 and $x^2$ grows')
    })

    it('keeps a formula that starts with a digit', () => {
      expect(processLaTeX('$2x+1$ is odd')).toBe('$2x+1$ is odd')
    })

    it('does not double-escape an escaped dollar', () => {
      expect(processLaTeX('Price \\$5')).toBe('Price \\$5')
    })

    it('leaves code alone', () => {
      expect(processLaTeX('run `echo $5 and $6` now')).toBe('run `echo $5 and $6` now')
    })
  })
})
