// Rebox: recognising the interstitial page of an anti-bot service (Cloudflare, Reddit, ...)

/** Titles that bot protection gives its interstitial page */
export const CHALLENGE_TITLE =
  /just a moment|attention required|verify you are human|are you a robot|captcha|access denied|security verification|humans only|pardon our interruption|checking your browser|one more step/i
/** The address of a proof-of-work check (Reddit): it solves itself and then goes back to the page */
export const CHALLENGE_URL = /[?&](js_challenge|jsc_token)=/i
/** Phrases of such a page's text; only trusted on a short page, a long article may quote them */
const CHALLENGE_TEXT =
  /performing security verification|verify you are human|verify you are not a bot|blocked by network security|checking your browser|enable javascript and cookies to continue|are you a (human|robot)|unusual traffic|complete the security check|humans only|access denied|let us know your cookie preferences/i
/** A real page is longer than any interstitial */
const CHALLENGE_MAX_CHARS = 1500

/** The text is an anti-bot interstitial and not the page that was asked for */
export function isChallengePage(title: string, markdown: string, url = ''): boolean {
  const text = markdown.trim()
  if (text.length >= CHALLENGE_MAX_CHARS) return false
  return CHALLENGE_TITLE.test(title) || CHALLENGE_TEXT.test(text) || CHALLENGE_URL.test(url)
}

const CHALLENGE_PARAMS = ['solution', 'js_challenge', 'jsc_token', 'jsc_orig_r']

/**
 * The address a page ended at, without the parameters of a proof-of-work check that Reddit and
 * others add (an opaque token that only costs the model tokens). Other addresses are untouched.
 */
export function withoutChallengeParams(url: string): string {
  if (!CHALLENGE_URL.test(url)) return url
  try {
    const u = new URL(url)
    for (const name of CHALLENGE_PARAMS) u.searchParams.delete(name)
    return u.toString()
  } catch {
    return url
  }
}
