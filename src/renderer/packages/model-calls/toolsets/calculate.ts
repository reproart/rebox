import { tool } from 'ai'
import { z } from 'zod'
import platform from '@/platform'

/**
 * calculate: exact arithmetic, dates and statistics in JavaScript, for chats without the Files
 * server's run_script (same QuickJS sandbox, no file access, 5 s).
 */
export function getCalculateToolSet() {
  if (!platform.calculate) return null
  const description = `

## calculate
For arithmetic, percentages, dates, unit conversions or statistics, run JavaScript with calculate instead of computing in your head; then give the result in your answer.`

  return {
    description,
    tools: {
      calculate: tool({
        description:
          'Run JavaScript (QuickJS: modern JS with Math, Date, BigInt, Intl; no files or network) and return the value of the last expression and console.log output. For exact arithmetic, dates, percentages, conversions, statistics. Limit: 5 s.',
        inputSchema: z.object({
          code: z
            .string()
            .describe('JavaScript; its last expression is the result, e.g. "(61000 * 1.175 * 0.88).toFixed(2)"'),
        }),
        execute: async ({ code }: { code: string }) => {
          const res = await platform.calculate?.(code)
          if (!res) return { error: 'calculate is not available' }
          return res.error ? { error: res.error } : { result: res.result }
        },
      }),
    },
  }
}
