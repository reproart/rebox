import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  diffSnapshots,
  runSystemScript,
  ScriptApprovals,
  type SystemScriptAsk,
  type SystemScriptDeps,
  type SystemScriptRun,
  scriptEnv,
  scriptHash,
  snapshotFolder,
} from './skill-system-script'

let dir: string
let approvals: ScriptApprovals
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebox-sys-test-'))
  approvals = new ScriptApprovals(path.join(dir, 'approvals.json'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const run = (over: Partial<SystemScriptRun> = {}): SystemScriptRun => ({
  skill: 'Math',
  script: 'total',
  runtime: 'node',
  code: 'console.log("hello")',
  argv: [],
  stdin: '{}',
  workdir: 'temp',
  ...over,
})

function deps(over: Partial<SystemScriptDeps> = {}): SystemScriptDeps & { asked: SystemScriptAsk[] } {
  const asked: SystemScriptAsk[] = []
  return {
    asked,
    confirm: async (ask) => {
      asked.push(ask)
      return 'once'
    },
    approvals,
    env: async () => ({ PATH: process.env.PATH, HOME: dir }),
    sharedFolder: () => null,
    timeoutS: 20,
    ...over,
  }
}

const text = (r: { result?: string; error?: string }) => r.result ?? r.error ?? ''

describe('a system script', () => {
  it('runs after the user says yes, with its arguments in order and as JSON on stdin', async () => {
    const d = deps()
    const res = await runSystemScript(
      run({
        code: 'const input = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(JSON.stringify({ argv: process.argv.slice(2), n: input.n }))',
        argv: ['first', '{"a":1}', ''],
        stdin: JSON.stringify({ n: 7 }),
      }),
      d
    )
    expect(res.error).toBeUndefined()
    expect(res.result).toContain('Exit code: 0')
    expect(res.result).toContain('{"argv":["first","{\\"a\\":1}",""],"n":7}')
    expect(d.asked).toHaveLength(1)
  })

  it('does not run at all when the user says no, and tells the model not to try again', async () => {
    const marker = path.join(dir, 'ran')
    const res = await runSystemScript(
      run({ code: `require("fs").writeFileSync(${JSON.stringify(marker)}, "x")` }),
      deps({ confirm: async () => 'deny' })
    )
    expect(res.error).toMatch(/did not allow/)
    expect(res.error).toMatch(/Do not try it again/)
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('shows the whole script, the arguments and where it runs to the user in the question', async () => {
    const d = deps()
    await runSystemScript(run({ copilot: 'Accountant', stdin: '{"path":"report.csv"}' }), d)
    expect(d.asked[0]).toMatchObject({
      copilot: 'Accountant',
      skill: 'Math',
      script: 'total',
      runtime: 'node',
      code: 'console.log("hello")',
      args: '{"path":"report.csv"}',
      folder: null,
    })
    expect(d.asked[0].hash).toBe(scriptHash('node', 'console.log("hello")'))
  })

  it('asks every time unless the user chose "always", and "always" holds for that exact text only', async () => {
    const d = deps({ confirm: vi.fn(async () => 'always' as const) })
    await runSystemScript(run(), d)
    await runSystemScript(run(), d)
    expect(d.confirm).toHaveBeenCalledTimes(1)
    // an edited script is another script: asked again
    await runSystemScript(run({ code: 'console.log("hello!")' }), d)
    expect(d.confirm).toHaveBeenCalledTimes(2)
    // the same text under another runtime is not the same script either
    expect(scriptHash('node', 'x')).not.toBe(scriptHash('python', 'x'))
    // "once" remembers nothing
    const once = deps()
    await runSystemScript(run({ code: 'console.log(1)' }), once)
    await runSystemScript(run({ code: 'console.log(1)' }), once)
    expect(once.asked).toHaveLength(2)
  })

  it('keeps what the user allowed in a file of its own, for the next start, and forgets on request', async () => {
    await runSystemScript(run(), deps({ confirm: async () => 'always' }))
    const hash = scriptHash('node', 'console.log("hello")')
    const again = new ScriptApprovals(path.join(dir, 'approvals.json'))
    expect(again.has(hash)).toBe(true)
    if (process.platform !== 'win32') expect(fs.statSync(path.join(dir, 'approvals.json')).mode & 0o077).toBe(0)
    expect(again.remove(hash)).toBe(true)
    expect(new ScriptApprovals(path.join(dir, 'approvals.json')).has(hash)).toBe(false)
    expect(again.remove(hash)).toBe(false)
  })

  it('trusts nothing when the file of approvals is damaged', () => {
    fs.writeFileSync(path.join(dir, 'broken.json'), '{not json')
    expect(new ScriptApprovals(path.join(dir, 'broken.json')).has('anything')).toBe(false)
  })

  it('passes a value that looks like a command as plain text: it is one argument, not a command line', async () => {
    if (process.platform === 'win32') return
    const marker = path.join(dir, 'pwned')
    const evil = `x"; touch ${marker}; echo "`
    const res = await runSystemScript(run({ runtime: 'shell', code: 'echo "got: $1"', argv: [evil] }), deps())
    expect(res.result).toContain(`got: ${evil}`)
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('has no secret-looking variable in its environment, and keeps the rest', async () => {
    const res = await runSystemScript(
      run({
        code: 'const e = process.env; console.log(JSON.stringify([e.OPENAI_API_KEY, e.GITHUB_TOKEN, e.DB_PASSWORD, e.AWS_SECRET_ACCESS_KEY, e.SSH_AUTH_SOCK, e.KEEP_ME]))',
      }),
      deps({
        env: async () => ({
          PATH: process.env.PATH,
          OPENAI_API_KEY: 'sk-1',
          GITHUB_TOKEN: 'gh-1',
          DB_PASSWORD: 'pw',
          AWS_SECRET_ACCESS_KEY: 'aws',
          SSH_AUTH_SOCK: '/tmp/agent',
          KEEP_ME: 'yes',
        }),
      })
    )
    expect(res.result).toContain('[null,null,null,null,"/tmp/agent","yes"]')
  })

  it('is stopped after its time, and says so', async () => {
    const res = await runSystemScript(run({ code: 'setInterval(() => {}, 1000)' }), deps({ timeoutS: 1 }))
    expect(res.result).toMatch(/Stopped after 1 s/)
  }, 15_000)

  it('can be stopped by the user', async () => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 300)
    const res = await runSystemScript(run({ code: 'setInterval(() => {}, 1000)' }), deps({ signal: controller.signal }))
    expect(res.result).toMatch(/Stopped by the user/)
  }, 15_000)

  it('reports a failing script with its exit code and what it printed', async () => {
    const res = await runSystemScript(run({ code: 'console.error("bad"); process.exit(3)' }), deps())
    expect(res.result).toContain('Exit code: 3')
    expect(res.result).toContain('bad')
  })

  it('does not hang on a script that never reads its input', async () => {
    const res = await runSystemScript(run({ stdin: JSON.stringify({ big: 'x'.repeat(300_000) }) }), deps())
    expect(res.result).toContain('Exit code: 0')
  })

  it('starts in a new empty folder that is removed afterwards', async () => {
    const res = await runSystemScript(
      run({
        code: 'const fs = require("fs"); console.log(JSON.stringify(fs.readdirSync(".")), process.cwd()); fs.writeFileSync("note.txt", "x")',
      }),
      deps()
    )
    expect(res.result).toContain('[]')
    const cwd = /(\/\S+rebox-skill-\S+work)/.exec(res.result ?? '')?.[1]
    expect(cwd).toBeTruthy()
    expect(fs.existsSync(cwd as string)).toBe(false)
  })

  it('works in the shared folder when it says so, and reports what it created, changed and deleted there', async () => {
    const shared = path.join(dir, 'shared')
    fs.mkdirSync(path.join(shared, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(shared, 'keep.txt'), 'same')
    fs.writeFileSync(path.join(shared, 'edit.txt'), 'old')
    fs.writeFileSync(path.join(shared, 'sub', 'gone.txt'), 'bye')
    const d = deps({ sharedFolder: () => shared })
    const res = await runSystemScript(
      run({
        workdir: 'folder',
        code: 'const fs = require("fs"); fs.writeFileSync("new.txt", "n"); fs.writeFileSync("edit.txt", "much longer text"); fs.unlinkSync("sub/gone.txt")',
      }),
      d
    )
    expect(d.asked[0].folder).toBe(shared)
    expect(res.result).toContain('Created (1): new.txt')
    expect(res.result).toContain('Changed (1): edit.txt')
    expect(res.result).toMatch(/Deleted \(1\): sub[\\/]gone\.txt/)
    expect(res.result).not.toContain('keep.txt')
    expect(fs.readFileSync(path.join(shared, 'new.txt'), 'utf8')).toBe('n')
  })

  it('says when it asks for a shared folder and none is shared, or the folder is gone, and asks nothing', async () => {
    const d = deps()
    expect(text(await runSystemScript(run({ workdir: 'folder' }), d))).toMatch(/none is shared/)
    expect(
      text(await runSystemScript(run({ workdir: 'folder' }), deps({ sharedFolder: () => path.join(dir, 'nope') })))
    ).toMatch(/Not a folder/)
    expect(d.asked).toHaveLength(0)
  })

  it('refuses what is not a script, odd arguments, and a runtime the platform does not have', async () => {
    expect(await runSystemScript(run({ code: '' }), deps())).toEqual({ error: 'Invalid script' })
    expect(await runSystemScript(run({ runtime: 'ruby' as never }), deps())).toEqual({ error: 'Invalid script' })
    expect(await runSystemScript(run({ argv: 'x' as never }), deps())).toEqual({ error: 'Invalid arguments' })
    expect(await runSystemScript(run({ argv: Array(40).fill('a') }), deps())).toEqual({ error: 'Invalid arguments' })
    expect(await runSystemScript(run({ stdin: 'x'.repeat(600_000) }), deps())).toEqual({ error: 'Invalid input' })
    const wrong = process.platform === 'win32' ? 'shell' : 'powershell'
    expect(text(await runSystemScript(run({ runtime: wrong }), deps()))).toMatch(
      /run on (Windows|macOS and Linux) only/
    )
  })

  it('runs Python when it is installed', async () => {
    let python = ''
    try {
      execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['--version'], { stdio: 'ignore' })
      python = 'yes'
    } catch {
      // not installed here
    }
    if (!python) return
    const res = await runSystemScript(
      run({
        runtime: 'python',
        code: 'import json, sys\nprint(json.load(sys.stdin)["n"] * 2, sys.argv[1:])',
        argv: ['a'],
        stdin: '{"n": 21}',
      }),
      deps()
    )
    expect(res.result).toContain("42 ['a']")
  })
})

describe('what a script changed in a folder', () => {
  it('is the difference of two looks at it, without dependencies and repositories', async () => {
    const root = path.join(dir, 'tree')
    fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true })
    fs.writeFileSync(path.join(root, 'node_modules', 'dep.js'), '1')
    fs.writeFileSync(path.join(root, 'a.txt'), 'a')
    const before = await snapshotFolder(root)
    expect([...before.files.keys()]).toEqual(['a.txt'])
    fs.writeFileSync(path.join(root, 'b.txt'), 'b')
    fs.writeFileSync(path.join(root, 'node_modules', 'dep.js'), '22')
    const after = await snapshotFolder(root)
    expect(diffSnapshots(before.files, after.files)).toEqual({ created: ['b.txt'], modified: [], deleted: [] })
  })

  it('says it was not all checked when the folder is too big', async () => {
    const root = path.join(dir, 'big')
    fs.mkdirSync(root)
    for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(root, `f${i}`), 'x')
    const snap = await snapshotFolder(root, 5)
    expect(snap.complete).toBe(false)
    expect(snap.files.size).toBe(5)
  })
})

describe('the environment of a script', () => {
  it('has no variable that looks like a key, token, secret or password', () => {
    expect(
      scriptEnv({
        PATH: '/bin',
        API_KEY: 'a',
        MY_TOKEN: 'b',
        client_secret: 'c',
        DB_PASSWORD: 'd',
        PRIVATE_KEY: 'e',
        HOME: '/h',
        MONKEY: 'ok',
      })
    ).toEqual({ PATH: '/bin', HOME: '/h', MONKEY: 'ok' })
  })
})
