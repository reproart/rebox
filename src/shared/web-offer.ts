import type { Message } from './types'
import { getMessageText } from './utils/message'

/**
 * Web search is off in a new chat, and an answer about something recent then comes from the model's memory. Under
 * such an answer the chat offers to switch the search on and answer again. Two signs, either is enough: the model
 * asked for it (the tool `need_web_search`), or the question itself is about something that changes, for models that
 * have no tools or do not think of using one.
 */

export const NEED_WEB_SEARCH_TOOL = 'need_web_search'

/** A longer message is a text to work on (to translate, to shorten), whose words say nothing about the question */
const QUESTION_MAX = 400

/** Deliberately few, to be right when they fire */
const FRESH: RegExp[] = [
  /(?<!\p{L})новост(?:и|ей|ях|ям)(?!\p{L})/iu,
  /(?<!\p{L})(?:погод[аыуе]|прогноз\s+погоды)(?!\p{L})/iu,
  /(?<!\p{L})курс\s+(?:доллар|евро|юан|рубл|валют|биткоин|биткойн)/iu,
  /(?<!\p{L})(?:последн|свеж|актуальн|нынешн)\p{L}*\s+(?:верси|релиз|цен|данн|событи|курс)/iu,
  /(?<!\p{L})сколько\s+(?:сейчас\s+)?сто[ия]т(?!\p{L})/iu,
  /(?<!\p{L})кто\s+(?:вчера\s+|сегодня\s+)?(?:выиграл|победил)/iu,
  /\b(?:latest|newest)\s+(?:news|version|release|price|prices|events?|data)\b/i,
  /\bcurrent\s+(?:news|price|prices|events|rate)\b/i,
  /\b(?:news\s+(?:about|on|today)|today'?s\s+news)\b/i,
  /\bweather\s+(?:in|for|today|tomorrow|forecast)\b/i,
  /\b(?:exchange\s+rate|stock\s+price)\b/i,
  /\bwho\s+won\b/i,
]

/** True for a short question about something that changes: news, weather, a rate, a price, this year */
export function asksForSomethingFresh(text: string, now = new Date()): boolean {
  const question = text.trim()
  if (!question || question.length > QUESTION_MAX) return false
  if (FRESH.some((re) => re.test(question))) return true
  const year = now.getFullYear()
  return new RegExp(`(?<!\\d)(?:${year}|${year + 1})(?!\\d)`).test(question) && question.includes('?')
}

/** Whether the answer (the last message of the chat) gets the offer, with web search off in the chat */
export function offersWebSearch(answer: Message, question: Message | undefined, now = new Date()): boolean {
  if (answer.role !== 'assistant' || answer.generating || answer.error || answer.errorCode || answer.isSummary) {
    return false
  }
  if (!question || question.role !== 'user') return false
  // nobody is at the screen for these, and a copilot called for the message has its own word on web search
  if (question.telegram || question.scheduled || question.api) return false
  if (question.copilotCall?.profile?.webBrowsing !== undefined) return false
  const calls = (answer.contentParts ?? []).flatMap((p) => (p.type === 'tool-call' ? [p.toolName] : []))
  if (calls.includes('web_search')) return false
  if (calls.includes(NEED_WEB_SEARCH_TOOL)) return true
  return !question.files?.length && !question.links?.length && asksForSomethingFresh(getMessageText(question), now)
}
