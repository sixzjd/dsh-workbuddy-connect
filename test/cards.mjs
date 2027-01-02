// DSH SlotCore with the actual WorkBuddy client bundle; no login or real requests.
// The client has no module dependencies beyond React (provided by the host).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'

const [, , host] = process.argv
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const slotSource = readFileSync(resolve(host, 'node_modules/@deepseek-ai/dsh-client-ui-slots/lib/client.js'), 'utf8')

function load(source, modules = {}) {
  let api
  const window = { __ModuleLoader__: { load({ factory }) { api = factory(name => modules[name] ?? {}) } } }
  runInNewContext(source, {
    window, console, queueMicrotask, URL, Intl,
    fetch: (...args) => globalThis.fetch(...args),
    setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout, setInterval: (fn, ms) => { const timer = setInterval(fn, ms); timer.unref?.(); return timer }, clearInterval,
  })
  return api
}

const { SlotCore } = load(slotSource)
const core = new SlotCore()
core.registerFactory({ name: 'settings.section.view', children: {
  'settings.section': { kind: 'list', scope: 'root' },
} }, () => null)
core.registerFactory({ name: 'plugins.main', children: {
  'plugins.detail.section': { kind: 'list', scope: 'root' },
  'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
} }, () => null)

// Minimal React stand-in: enough to render registered components without a DOM.
// Hook state is per component; effects run after render so the diagnostics fetch
// can resolve and the component can be rendered again with its updated state.
const hooksByComponent = new WeakMap()
let hookIndex = 0
let currentComponent = null
const effects = []
const React = {
  createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
  Fragment: 'Fragment',
  useState(initial) {
    const hooks = hooksByComponent.get(currentComponent)
    const i = hookIndex++
    if (hooks[i] === undefined) hooks[i] = { value: typeof initial === 'function' ? initial() : initial }
    return [hooks[i].value, (next) => { hooks[i].value = typeof next === 'function' ? next(hooks[i].value) : next }]
  },
  useRef(initial) {
    const hooks = hooksByComponent.get(currentComponent)
    const i = hookIndex++
    if (hooks[i] === undefined) hooks[i] = { current: initial }
    return hooks[i]
  },
  useCallback(fn) { hookIndex++; return fn },
  useMemo(fn) { hookIndex++; return fn() },
  useEffect(fn) { hookIndex++; effects.push(fn) },
  useSyncExternalStore(_subscribe, getSnapshot) { hookIndex++; return getSnapshot() },
}
function render(component, props = {}) {
  hookIndex = 0
  if (typeof component === 'function') {
    if (!hooksByComponent.has(component)) hooksByComponent.set(component, [])
    currentComponent = component
    return component(props)
  }
  return component
}
function renderVariant(variant, props) {
  if (variant?.type && variant?.props) return render(variant.type, variant.props)
  return variant
}
async function flush() {
  for (let pass = 0; pass < 4; pass += 1) {
    const pending = effects.splice(0)
    for (const fn of pending) await fn()
    await new Promise(done => setImmediate(done))
  }
}

const cleanup = []
const localeListeners = new Set()
const locale = {
  active: 'zh',
  getLocale: () => ({ active: locale.active }),
  getSnapshot: () => ({ active: locale.active }),
  subscribe(fn) { localeListeners.add(fn); return () => localeListeners.delete(fn) },
  bind: () => key => key,
}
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
const originalFetch = globalThis.fetch
let preference = true
let rejectSave = false
globalThis.fetch = async (url, options) => {
  assert.equal(url, '/plugins/dsh-workbuddy-connect/preferences')
  if (options.method === 'POST') {
    assert.equal(options.headers['x-dsh-workbuddy-connect-key'], 'test-key')
    if (rejectSave) return { ok: false }
    const body = JSON.parse(options.body)
    assert.equal(body.action, 'set')
    preference = body.showSidebarPanel
  }
  return { ok: true, json: async () => ({ ok: true, preferencesKey: 'test-key', preferences: { showSidebarPanel: preference } }) }
}
core.registerFactory({ name: 'layout.shell', children: {
  main: { kind: 'keyed', scope: 'root' },
  'sidebar.panellist': { kind: 'list', scope: 'root' },
} }, () => null)
const api = load(client, { react: React })
api.apply({
  slots, locale,
  effect(fn) { const value = fn(); if (typeof value === 'function') cleanup.push(value) },
})
await new Promise(done => setImmediate(done))

assert.deepEqual(Array.from(api.inject), ['slots', 'locale'])
assert.deepEqual(Array.from(core.entries('settings.section'), e => e.options.id), ['workbuddy'])
assert.deepEqual(Array.from(core.entries('plugins.bundle.config'), e => e.options.key), ['@sixzjd/dsh-workbuddy-connect'])
assert.deepEqual(Array.from(core.entries('plugins.detail.section'), e => e.options.id), ['dsh-workbuddy-connect-diagnostics'])
assert.equal(core.entries('plugin-settings.item').length, 0, 'the shared plugin-settings container is still registered')
const section = core.entries('settings.section')[0]
const bundleConfig = core.entries('plugins.bundle.config')[0]
const diag = core.entries('plugins.detail.section')[0]
assert.equal(section.options.order, 900)
assert.equal(diag.options.order, 50)
assert.equal(section.options.label(), 'WorkBuddy')

const wbSubject = { kind: 'bundle', pkg: { name: '@sixzjd/dsh-workbuddy-connect', installed: true, enabled: true, rows: [] } }
const otherSubject = { kind: 'bundle', pkg: { name: '@sixzjd/dsh-qoder-connect', installed: true, enabled: true, rows: [] } }
assert.equal(render(diag.component, { subject: otherSubject }), null)
assert.equal(render(diag.component, { subject: { kind: 'item', id: 'x' } }), null)

const entries = () => core.entries('sidebar.panellist')
const panel = core.entries('main')[0]
assert.equal(panel.options.key, 'workbuddy')
assert.equal(entries().length, 1)
const icon = entries()[0]
assert.equal(icon.options.id, panel.options.key)
assert.equal(icon.options.label, 'WorkBuddy')
const svg = render(icon.component, { size: 20 })
assert.equal(svg.props.width, 20)
assert.equal(svg.props.fill, 'currentColor')
assert.equal(svg.props.children[0].type, 'path')
const panelTree = render(panel.component)
assert.equal(panelTree.props.children[1].props.children[1].props.panel, true)
const sidebar = render(bundleConfig.component).props.children[0]
const switchProps = () => render(sidebar.type, sidebar.props).props.children[1].props
assert.equal(switchProps().role, 'switch')
assert.equal(switchProps()['aria-label'], '左侧栏显示入口')
assert.equal(switchProps()['aria-checked'], true)
rejectSave = true
await switchProps().onClick()
assert.equal(switchProps()['aria-checked'], true)
assert.equal(entries().length, 1)
rejectSave = false
await switchProps().onClick()
assert.equal(preference, false)
assert.equal(entries().length, 0)
assert.equal(core.entries('main').length, 1)
await switchProps().onClick()
assert.equal(entries().length, 1)
assert.equal(preference, true)
assert.equal(client.includes('从桌面 App 导入（'), false)
assert.equal(client.includes('Import from desktop ('), false)
globalThis.fetch = async () => ({ ok: true, json: async () => ({ status: 'ok', version: '0.4.2', variants: {
  'workbuddy-global': { provider: 'workbuddy-global', displayName: 'WorkBuddy Global', available: false, issue: 'registration',
    auth: { state: 'signed-in' }, catalog: { models: [] } },
  workbuddy: { provider: 'workbuddy', displayName: 'WorkBuddy China', available: true,
    auth: { state: 'signed-in' }, catalog: { models: [{ id: 'm1', enabled: true }, { id: 'm2', enabled: false }] } },
} }) })
try {
  render(diag.component, { subject: wbSubject })
  await flush()
  const wbTree = JSON.stringify(render(diag.component, { subject: wbSubject }))
  assert.match(wbTree, /插件诊断/)
  assert.match(wbTree, /能力与数据使用/)
  assert.match(wbTree, /读取环境变量/)
  assert.match(wbTree, /调用模型接口/)
  assert.match(wbTree, /0\.4\.2/)
  assert.match(wbTree, /模型注册失败/)
  assert.match(wbTree, /workbuddy-global/)
  assert.match(wbTree, /已启用模型/)
  assert.match(wbTree, /1/)

  locale.active = 'en'
  for (const listener of [...localeListeners]) listener()
  await flush()
  const enTree = JSON.stringify(render(diag.component, { subject: wbSubject }))
  assert.match(enTree, /Plugin diagnostics/)
  assert.match(enTree, /Capabilities and data use/)
  assert.match(enTree, /Run commands/)
  assert.doesNotMatch(enTree, /能力与数据使用/)
  assert.match(enTree, /Model registration failed/)
  assert.match(enTree, /Enabled models/)

  locale.active = 'zh'
  for (const listener of [...localeListeners]) listener()
  await flush()
  const wrapper = render(section.component, {})
  const child = wrapper.props.children[1]
  render(child.type, child.props)
  await flush()
  const cardTree = render(child.type, child.props)
  const cardText = JSON.stringify(cardTree)
  assert.match(cardText, /接入 WorkBuddy 模型/)
  assert.match(cardText, /"aria-expanded":false/)
  assert.equal(bundleConfig.options.key, '@sixzjd/dsh-workbuddy-connect')
  const bundleWrapper = render(bundleConfig.component, { view: 'page' })
  assert.equal(bundleWrapper.props.className, 'wb-settings')
  assert.equal(bundleWrapper.props.children[1].type, child.type, 'the bundle settings tab must render the same WorkBuddy card')
  const toggle = cardTree.props.children[1]
  toggle.props.onClick()
  const openCard = render(child.type, child.props)
  const openTree = JSON.stringify(openCard)
  const body = openCard.props.children.find((value) => value?.props?.className === 'wb-body')
  const variant = body.props.children.find((value) => value?.props?.provider)
  assert.ok(variant, 'the active variant section was not rendered')
  const variantTree = JSON.stringify(renderVariant(variant))
  assert.match(variantTree, /当前账号/)
  assert.match(variantTree, /模型注册失败/)

  // A status refresh can change the account list while the dialog is open.
  const accounts = [{ active: true, nickname: 'Demo', hash: 'a' }]
  variant.props.status.variants[variant.props.provider].accounts = accounts
  const posts = []
  globalThis.fetch = async (_, opts) => {
    if (opts?.body) posts.push(JSON.parse(opts.body))
    return { ok: true, json: async () => ({ status: 'ok', variants: {} }) }
  }
  function button(label) {
    function find(node) {
      if (node?.type === 'button' && node.props.children.includes(label)) return node.props
      for (const child of node?.props?.children ?? []) {
        const result = find(child)
        if (result) return result
      }
    }
    return find(renderVariant(variant))
  }
  button('删除当前').onClick()
  button('取消').onClick()
  button('清除全部').onClick()
  accounts.push({ hash: 'b' })
  assert.equal(button('确认移除').disabled, true)
  button('确认移除').onClick()
  button('取消').onClick()
  assert.equal(posts.length, 0)
  button('删除当前').onClick()
  button('确认移除').onClick()
  assert.equal(posts.length, 1)
  assert.equal(posts[0].action, 'remove')
  assert.equal(posts[0].hash, 'a')
  assert.equal(posts[0].provider, 'workbuddy-global')
} finally {
  globalThis.fetch = originalFetch
}

for (const dispose of cleanup.reverse()) dispose()
await new Promise(done => setImmediate(done))
assert.equal(core.entries('settings.section').some(e => e.options.id === 'workbuddy'), false)
assert.equal(core.entries('plugins.bundle.config').some(e => e.options.key === '@sixzjd/dsh-workbuddy-connect'), false)
assert.equal(core.entries('plugins.detail.section').some(e => e.options.id === 'dsh-workbuddy-connect-diagnostics'), false)
assert.equal(entries().length, 0)
assert.equal(core.entries('main').length, 0)
assert.equal(localeListeners.size, 0, 'locale listener leaked after disposal')

console.log('PASS: sidebar panel, switch and failed save, native settings entry, bundle config, live locale, plugin diagnostics, and disposal')
