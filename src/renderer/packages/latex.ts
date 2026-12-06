// 完全参考了： https://github.com/danny-avila/LibreChat/blob/main/client/src/utils/latex.ts

/**
 * Preprocesses LaTeX content by replacing delimiters and escaping certain characters.
 *
 * @param content The input string containing LaTeX expressions.
 * @returns The processed string with replaced delimiters and escaped characters.
 */
export function processLaTeX(content: string): string {
  // Step 1: Protect code blocks
  const codeBlocks: string[] = []
  content = content.replace(/(```[\s\S]*?```|`[^`\n]+`)/g, (_, code) => {
    codeBlocks.push(code)
    return `<<CODE_BLOCK_${codeBlocks.length - 1}>>`
  })

  // Step 2: Protect existing LaTeX expressions
  const latexExpressions: string[] = []
  // A single-dollar formula follows Pandoc's rules: the opening $ is followed by a non-space, the
  // closing $ follows a non-space and is not followed by a digit. "$0.04 in / $0.30 out" is two prices.
  content = content.replace(
    /(\$\$[\s\S]*?\$\$|\$(?!\s)[^$\n]*?[^\s$]\$(?!\d)|\$[^\s$]\$(?!\d)|\\\[[\s\S]*?\\\]|\\\(.*?\\\))/g,
    (match) => {
      latexExpressions.push(match)
      return `<<LATEX_${latexExpressions.length - 1}>>`
    }
  )

  // Step 3: Every single $ left over belongs to no formula (a price, "US$", an unfinished formula): escape it
  content = content.replace(/(?<![\\$])\$(?!\$)/g, '\\$')

  // Step 4: Restore LaTeX expressions
  content = content.replace(/<<LATEX_(\d+)>>/g, (_, index) => latexExpressions[parseInt(index)])

  // Step 5: Restore code blocks
  content = content.replace(/<<CODE_BLOCK_(\d+)>>/g, (_, index) => codeBlocks[parseInt(index)])

  // Step 6: Apply additional escaping functions
  content = escapeBrackets(content)
  content = escapeMhchem(content)

  return content
}

export function escapeBrackets(text: string): string {
  const pattern = /(```[\S\s]*?```|`.*?`)|\\\[([\S\s]*?[^\\])\\]|\\\((.*?)\\\)/g
  return text.replace(
    pattern,
    (
      match: string,
      codeBlock: string | undefined,
      squareBracket: string | undefined,
      roundBracket: string | undefined
    ): string => {
      if (codeBlock != null) {
        return codeBlock
      } else if (squareBracket != null) {
        return `$$${squareBracket}$$`
      } else if (roundBracket != null) {
        return `$${roundBracket}$`
      }
      return match
    }
  )
}

export function escapeMhchem(text: string) {
  return text.replaceAll('$\\ce{', '$\\\\ce{').replaceAll('$\\pu{', '$\\\\pu{')
}
