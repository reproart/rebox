import type { ModelInterface } from '@shared/models/types'
import { buildSynthesisMessages, cleanSynthesis, synthesisLegend } from '@shared/synthesis'
import { getModelSettings } from '@shared/utils/model_settings'
import type { ModelMessage } from 'ai'
import { createModel } from '@/adapters'
import * as chatStore from '@/stores/chatStore'
import { type Versions, versionsOf } from '@/stores/session/synthesis'
import { settingsStore } from '@/stores/settingsStore'
import { expertDisplayName } from '../model-calls/toolsets/expert'

type T = (key: string, options?: Record<string, unknown>) => string

/**
 * The draft for the input box: an introduction that says what the summary is and who wrote what, the summary, and a
 * closing line that says what is wanted of the model (the user edits all of it before it is sent). The main model did
 * not see the other versions and does not expect a summary, so the introduction is what makes the message clear.
 */
export function composeSynthesisDraft(t: T, versions: Versions, synthesis: string, synthesizer: string): string {
  const others = versions.answers
    .filter((_, i) => i !== versions.activeIndex)
    .map((a) => a.model?.trim())
    .filter((name): name is string => !!name)
  const names = [...new Set(others)].join(', ') || t('other models')
  const intro = t(
    'Above is your answer to my question. I also got answers from other models ({{others}}), and {{synthesizer}} merged all the answers, yours included, into one summary, which is below. Treat it as material to work with, not as your earlier answer: where the answers disagreed, the summary says so.',
    { others: names, synthesizer }
  )
  const legend = t('In the summary the answers are named: {{legend}}.', {
    legend: synthesisLegend(versions.answers, t('a model') ?? 'a model'),
  })
  const ask = t('What I need: a final answer to my question that takes the summary into account.')
  return `${intro}\n\n${legend}\n\n---\n\n${synthesis}\n\n---\n\n${ask}`
}

/**
 * Merges the versions of an answer into one with the expert model, or with the chat's own model when none is chosen,
 * and returns the draft for the input box with the name of the model that did it. Nothing in the chat is changed: the
 * versions stay as they are, and what comes back is only text.
 */
export async function runSynthesis(
  sessionId: string,
  forkMessageId: string,
  t: T,
  signal?: AbortSignal
): Promise<{ draft: string; synthesizer: string }> {
  const session = await chatStore.getSession(sessionId)
  if (!session) throw new Error('The chat was not found.')
  const versions = versionsOf(session, forkMessageId)
  if (!versions || versions.answers.length < 2) throw new Error('There are fewer than two answers to merge.')
  const settings = settingsStore.getState().getSettings()
  const expert = settings.expertModel
  const model: ModelInterface = await createModel(
    expert?.provider && expert.model
      ? getModelSettings(settings, expert.provider, expert.model)
      : ({ ...settings, ...session.settings } as never),
    undefined,
    { purpose: 'agent', sessionId }
  )
  const synthesizer = (expert && expertDisplayName(settings)) || model.modelId
  const { system, user } = buildSynthesisMessages(versions.question, versions.answers)
  const messages: ModelMessage[] = model.isSupportSystemMessage()
    ? [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ]
    : [{ role: 'user', content: `${system}\n\n${user}` }]
  const result = await model.chat(messages, { signal, ...(expert ? { thinkingLevel: 'high' as const } : {}) })
  const merged = cleanSynthesis(
    (result.contentParts ?? [])
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join('')
  )
  if (!merged) throw new Error('The model gave no answer.')
  return { draft: composeSynthesisDraft(t, versions, merged, synthesizer), synthesizer }
}
