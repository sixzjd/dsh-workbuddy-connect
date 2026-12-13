// DSH SlotCore with the actual client bundles, no login or rendering side effects.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'

const [, , host, siblings] = process.argv
function load(path) {
  let api
  const window = { __ModuleLoader__: { load({ factory }) { api = factory(() => ({})) } } }
  runInNewContext(readFileSync(path, 'utf8'), { window, console, queueMicrotask, URL, Intl })
  return api
}
const { SlotCore } = load(resolve(host, 'node_modules/@deepseek-ai/dsh-client-ui-slots/lib/client.js'))
const clients = {
  workbuddy: load(new URL('../client.js', import.meta.url)),
  qoder: load(resolve(siblings, 'dsh-qoder-connect/lib/client.js')),
  opencode: load(resolve(siblings, '@sixzjd/dsh-opencode-connect/client.js')),
}
const core = new SlotCore()
core.registerFactory({ name: 'settings.section.view', children: {
  'settings.section': { kind: 'list', scope: 'root' },
  'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
} }, () => null)
const installed = new Map()
function enable(id) {
  const cleanup = []
  const slots = {
    entries: core.entries.bind(core), register: core.register.bind(core), subscribe: core.subscribe.bind(core),
    inject(name, attach) {
      let detach
      const update = () => {
        detach?.()
        detach = core.spec(name) ? attach() : undefined
      }
      const stop = core.subscribeDeclaration(name, update)
      update()
      const dispose = () => { stop(); detach?.(); detach = undefined }
      cleanup.push(dispose)
      return dispose
    },
  }
  clients[id].apply({ slots, locale: { bind: () => x => x, getLocale: () => ({ active: 'zh' }) },
    inject() {}, effect() {}, get() {} })
  installed.set(id, () => cleanup.reverse().forEach(stop => stop()))
}
async function verify() {
  await new Promise(done => setImmediate(done))
  assert.deepEqual(Array.from(core.entries('plugin-settings.item'), e => e.options.id).sort(),
    [...installed.keys()].map(name => 'dsh-' + name + '-connect').sort())
  assert.equal(core.entries('plugins.bundle.config').some(e => e.options.key === '@sixzjd/dsh-workbuddy-connect'), false)
}
for (const order of [['qoder', 'workbuddy', 'opencode'], ['workbuddy', 'qoder', 'opencode'], ['opencode', 'qoder', 'workbuddy']]) {
  for (const id of order) enable(id)
  await verify()
  for (const id of order) {
    installed.get(id)()
    installed.delete(id)
    await verify()
  }
}
console.log('PASS: shared settings recovery, no WorkBuddy detail panel')
