/**
 * Second pass: the user switches it on for one message. After the model answers, a fresh run of the
 * same model (clean context, the same tools) gets the request and the draft, checks every claim that
 * matters against its sources and reports. The chat model then writes the final answer from that
 * report. The check is stored in the reply as a tool-card part with this name, holding the draft and
 * the report; it is for the chat window only, a model never gets it back.
 */
export const SECOND_PASS_TOOL = 'second_pass'

export const isSecondPassPart = (part: { type: string; toolName?: string }) =>
  part.type === 'tool-call' && part.toolName === SECOND_PASS_TOOL
