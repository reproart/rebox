/**
 * How a chat from a copilot starts: a greeting shown on the new-chat screen, a template for the first message with
 * fields to fill in, and quick actions (buttons that put a ready phrase into the input or send it). All of it is
 * text the user wrote; none of it reaches the model except what ends up in a message the user sends.
 */

export interface StarterAction {
  label: string
  /** put into the input, or sent when `send` is set */
  text: string
  send?: boolean
}

export interface Starter {
  greeting?: string
  /** the first message with fields: `{{name}}` to fill in, `{{name|default}}` with a ready value */
  template?: string
  actions?: StarterAction[]
}

export const STARTER_GREETING_MAX = 1000
export const STARTER_TEMPLATE_MAX = 4000
export const STARTER_ACTIONS_MAX = 8
export const STARTER_LABEL_MAX = 40
export const STARTER_ACTION_TEXT_MAX = 2000

/** A starter as it may be kept: trimmed, within the limits, without empty parts; undefined when nothing is left */
export function cleanStarter(starter: Starter | undefined): Starter | undefined {
  if (!starter) return undefined
  const greeting = (starter.greeting ?? '').trim().slice(0, STARTER_GREETING_MAX)
  const template = (starter.template ?? '').replace(/\r\n?/g, '\n').trim().slice(0, STARTER_TEMPLATE_MAX)
  const actions = (starter.actions ?? [])
    .map((a) => ({
      label: (a?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, STARTER_LABEL_MAX),
      text: (a?.text ?? '').trim().slice(0, STARTER_ACTION_TEXT_MAX),
      ...(a?.send ? { send: true } : {}),
    }))
    .filter((a) => a.label && a.text)
    .slice(0, STARTER_ACTIONS_MAX)
  const out: Starter = {
    ...(greeting ? { greeting } : {}),
    ...(template ? { template } : {}),
    ...(actions.length > 0 ? { actions } : {}),
  }
  return Object.keys(out).length > 0 ? out : undefined
}

const FIELD = /\{\{\s*([^{}|\s][^{}|\n]*?)\s*(?:\|([^{}\n]*))?\}\}/g

export interface TemplateFill {
  /** the first message, with ready values put in; fields without one stay as `{{name}}` */
  text: string
  /** the fields left to fill in, as they stand in `text` */
  fields: string[]
  /** where the first of them is, to be selected so that typing replaces it; null when none is left */
  select: { start: number; end: number } | null
}

/** The template as the first message: `{{name|default}}` becomes its default, `{{name}}` stays to be filled in */
export function fillTemplate(template: string): TemplateFill {
  const text = template.replace(FIELD, (all, name: string, dflt: string | undefined) =>
    dflt !== undefined && dflt.trim() !== '' ? dflt.trim() : `{{${name.trim()}}}`
  )
  const fields = [...new Set([...text.matchAll(FIELD)].map((m) => m[0]))]
  const first = fields.length > 0 ? text.indexOf(fields[0]) : -1
  return { text, fields, select: first >= 0 ? { start: first, end: first + fields[0].length } : null }
}

/** The fields (from `fields`) that are still in the text */
export function unresolvedFields(text: string, fields: string[]): string[] {
  return fields.filter((f) => text.includes(f))
}

/**
 * The next field to fill in after `from` (or the one before it, going back), wrapping round; null when none is left.
 * Used by Tab and Shift+Tab in the input.
 */
export function nextField(
  text: string,
  fields: string[],
  from: number,
  backwards = false
): { start: number; end: number } | null {
  const spots = fields
    .flatMap((f) => {
      const out: { start: number; end: number }[] = []
      for (let at = text.indexOf(f); at !== -1; at = text.indexOf(f, at + f.length)) {
        out.push({ start: at, end: at + f.length })
      }
      return out
    })
    .sort((a, b) => a.start - b.start)
  if (spots.length === 0) return null
  if (backwards) return [...spots].reverse().find((s) => s.start < from) ?? spots[spots.length - 1]
  return spots.find((s) => s.start >= from) ?? spots[0]
}
