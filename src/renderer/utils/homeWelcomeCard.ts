export type HomeWelcomeCardMode = 'none' | 'setup'

/** The welcome card asks to add a model provider while none is set up */
export function getHomeWelcomeCardMode(params: { providerCount: number }): HomeWelcomeCardMode {
  return params.providerCount > 0 ? 'none' : 'setup'
}
