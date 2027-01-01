import { MessageChannel, type MessagePort, Worker } from 'node:worker_threads'

/**
 * Work that computes for long runs in threads beside the main process: the main process passes keys and clicks on to
 * the window, so while it computes the window stands still. A thread takes one job at a time and is kept for the next
 * one for a while. A job that overruns its time, or breaks its thread, costs that thread, not the app.
 */

/** What goes to the thread; its side is thread.ts */
export interface JobMessage {
  data: unknown
  /** to call the main process back, when the job may */
  port?: MessagePort
  /** the thread sleeps on it until the answer to a call is in the port */
  flag?: SharedArrayBuffer
}
export type JobAnswer = { ok: true; result: unknown } | { ok: false; error: string }
export type CallAnswer = { value: unknown } | { error: string }

export class JobTimeout extends Error {
  constructor() {
    super('The job took too long and was stopped')
    this.name = 'JobTimeout'
  }
}

export interface JobOptions {
  /** the thread is ended after this; the time in the queue does not count */
  timeoutMs: number
  /** What the job asks of the main process while it runs. Never called once the job is over. */
  onCall?: (name: string, args: unknown[]) => unknown
}

interface Job extends JobOptions {
  data: unknown
  resolve: (result: unknown) => void
  reject: (error: Error) => void
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

export class WorkerPool {
  private idle: { worker: Worker; wake: () => void }[] = []
  private busy = 0
  private queue: Job[] = []

  constructor(
    private readonly code: string,
    private readonly opts: { max: number; idleMs?: number }
  ) {}

  run<T>(data: unknown, opts: JobOptions): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ data, ...opts, resolve: resolve as (result: unknown) => void, reject })
      this.next()
    })
  }

  private next() {
    while (this.busy < this.opts.max) {
      const job = this.queue.shift()
      if (!job) return
      this.busy++
      const waiting = this.idle.pop()
      waiting?.wake()
      try {
        this.start(waiting?.worker ?? new Worker(this.code, { eval: true }), job)
      } catch (e) {
        this.busy--
        job.reject(e instanceof Error ? e : new Error(String(e)))
      }
    }
  }

  private start(worker: Worker, job: Job) {
    worker.ref()
    const channel = job.onCall ? new MessageChannel() : undefined
    const flag = channel ? new SharedArrayBuffer(4) : undefined
    let over = false

    const finish = (settle: () => void, keep: boolean) => {
      if (over) return
      over = true
      clearTimeout(timer)
      // one by one: removeAllListeners() would take the worker's own off too, and it would never answer again
      worker.off('message', onMessage).off('error', onError).off('exit', onExit)
      channel?.port1.close()
      if (keep) this.rest(worker)
      else {
        // an error while it is being ended has nobody to tell
        worker.on('error', () => undefined)
        void worker.terminate()
      }
      this.busy--
      settle()
      this.next()
    }

    const timer = setTimeout(() => finish(() => job.reject(new JobTimeout()), false), job.timeoutMs)
    const onMessage = (answer: JobAnswer) =>
      finish(() => (answer.ok ? job.resolve(answer.result) : job.reject(new Error(answer.error))), true)
    const onError = (e: unknown) => finish(() => job.reject(e instanceof Error ? e : new Error(String(e))), false)
    const onExit = () => finish(() => job.reject(new Error('The thread of the job ended')), false)
    worker.on('message', onMessage).on('error', onError).on('exit', onExit)

    channel?.port1.on('message', ([name, args]: [string, unknown[]]) => {
      // a job that was stopped must not write another file
      if (over || !flag) return
      let answer: CallAnswer
      try {
        answer = { value: job.onCall?.(name, args) }
      } catch (e) {
        answer = { error: errorText(e) }
      }
      channel.port1.postMessage(answer)
      const cell = new Int32Array(flag)
      Atomics.store(cell, 0, 1)
      Atomics.notify(cell, 0)
    })

    const message: JobMessage = { data: job.data, port: channel?.port2, flag }
    worker.postMessage(message, channel ? [channel.port2] : [])
  }

  private rest(worker: Worker) {
    worker.unref()
    const wake = () => {
      clearTimeout(timer)
      worker.off('error', gone).off('exit', gone)
    }
    const gone = () => {
      wake()
      this.idle = this.idle.filter((x) => x.worker !== worker)
    }
    const timer = setTimeout(() => {
      gone()
      worker.on('error', () => undefined)
      void worker.terminate()
    }, this.opts.idleMs ?? 60_000)
    timer.unref()
    worker.on('error', gone).on('exit', gone)
    this.idle.push({ worker, wake })
  }
}
