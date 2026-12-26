/** The width of the narrow text of chats and notes, in percent of the usual one (56rem), as the user may set it */
export const NARROW_WIDTH_MIN = 60
export const NARROW_WIDTH_MAX = 160
export const NARROW_WIDTH_DEFAULT = 100

export const clampNarrowWidth = (percent: number) =>
  Number.isFinite(percent)
    ? Math.min(NARROW_WIDTH_MAX, Math.max(NARROW_WIDTH_MIN, Math.round(percent)))
    : NARROW_WIDTH_DEFAULT
