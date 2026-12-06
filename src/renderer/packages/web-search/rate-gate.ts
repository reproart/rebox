// Rebox: search APIs limit the rate (Brave's free plan: one request per second). A model that runs
// several searches in a row gets "429" for all but the first, and that used to show up as "no results".

export function createRateGate(minIntervalMs: number) {
  let last = Number.NEGATIVE_INFINITY
  let tail: Promise<void> = Promise.resolve()
  return function run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const turn = tail.then(async () => {
      if (signal?.aborted) throw signal.reason ?? new Error('aborted')
      const wait = last + minIntervalMs - Date.now()
      if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait))
      last = Date.now()
    })
    tail = turn.catch(() => {})
    return turn.then(task)
  }
}
