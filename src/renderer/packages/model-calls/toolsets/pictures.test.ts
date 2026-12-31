import { DRAW_PICTURE_TOOL, PICTURES_PER_ANSWER } from '@shared/pictures'
import { TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import { describe, expect, it, vi } from 'vitest'
import { type DrawOutcome, getPicturesToolSet, type PicturesAccess } from './pictures'

const made: DrawOutcome = { status: 'done', id: 'p1', storageKey: 'k', mimeType: 'image/png', bytes: 9, model: 'M' }
const setOf = (outcome: DrawOutcome) => {
  const draw = vi.fn<PicturesAccess['draw']>(async () => outcome)
  // biome-ignore lint/suspicious/noExplicitAny: tool() executes are typed loosely
  const t = getPicturesToolSet({ draw }).tools[DRAW_PICTURE_TOOL] as any
  // biome-ignore lint/suspicious/noExplicitAny: the result is what is tested
  const run = (input: unknown): Promise<any> => t.execute(input, { toolCallId: 't', messages: [] })
  return { draw, run, t }
}

describe('draw_picture', () => {
  it('keeps the picture for the card, and tells the model of it in words', async () => {
    const { draw, run, t } = setOf(made)
    const result = await run({ prompt: ' a fox ', shape: 'landscape', from: 'p0' })
    expect(draw).toHaveBeenCalledWith({ prompt: 'a fox', aspectRatio: '3:2', from: 'p0' }, undefined)
    expect(result[TOOL_RESULT_UI_KEY]).toEqual({ picture: { id: 'p1', prompt: 'a fox', model: 'M', from: 'p0' } })
    const output = await t.toModelOutput({ toolCallId: 't', input: {}, output: result })
    expect(output.type).toBe('text')
    expect(output.value).toContain('Drawn as p1')
    expect(output.value).not.toContain('a fox')
  })

  it('says why there is no picture', async () => {
    for (const [outcome, words] of [
      [{ status: 'declined' }, 'does not want'],
      [{ status: 'no-source' }, 'no picture "p9"'],
      [{ status: 'error', message: 'quota' }, 'quota'],
    ] as [DrawOutcome, string][]) {
      const { run, t } = setOf(outcome)
      const result = await run({ prompt: 'a fox', from: 'p9' })
      const output = await t.toModelOutput({ toolCallId: 't', input: {}, output: result })
      expect(output).toEqual({ type: 'error-text', value: expect.stringContaining(words) })
    }
  })

  it('stops at the limit of an answer, counting only what was drawn', async () => {
    const { draw, run } = setOf(made)
    draw.mockResolvedValueOnce({ status: 'declined' })
    await run({ prompt: 'no' })
    const all = await Promise.all(Array.from({ length: PICTURES_PER_ANSWER + 2 }, () => run({ prompt: 'a fox' })))
    expect(all.filter((r) => !r.isError)).toHaveLength(PICTURES_PER_ANSWER)
    expect(draw).toHaveBeenCalledTimes(PICTURES_PER_ANSWER + 1)
  })
})
