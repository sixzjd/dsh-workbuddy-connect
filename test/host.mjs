// Run against the host's own node_modules, without touching a live profile.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'

const root = resolve(process.argv[2])
const parentURL = pathToFileURL(resolve(root, 'package.json')).href
const piRoot = process.argv[3] ? resolve(process.argv[3]) : root
const version = name => JSON.parse(readFileSync(resolve(name.startsWith('@earendil-works/') ? piRoot : root, 'node_modules', name, 'package.json'))).version
console.log('DSH', version('@deepseek-ai/dsh-llm'), 'pi-ai', version('@earendil-works/pi-ai'))
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier, specifier.startsWith('@') && context.parentURL?.startsWith(new URL('../lib/', import.meta.url).href)
      ? { ...context, parentURL: specifier.startsWith('@earendil-works/') ? pathToFileURL(resolve(piRoot, 'package.json')).href : parentURL }
      : context)
  },
})
process.env.DSH_WORKBUDDY_CONNECT_PORT = '0'
const { createWorkBuddyAdapter } = await import('../lib/adapter.js')
const { createWorkBuddyShim } = await import('../lib/shim.js')
const { WorkBuddyCatalog } = await import('../lib/catalog.js')
const { prepareChatBody, prepareInternationalChatBody } = await import('../lib/upstream.js')
const { WORKBUDDY_VARIANTS } = await import('../lib/variants.js')
const image = { attachmentId: 'img1', width: 1, height: 1, mediaType: 'image/png' }
for (const variant of WORKBUDDY_VARIANTS) {
  const provider = variant.id
  const catalog = new WorkBuddyCatalog({ region: variant.region, initial: [] })
  const entries = ['hy4flash-free', 'deepseek-v4.1-flash'].map((id, i) => ({
    id, name: id, supportsImages: true, contextWindow: 300000, maxTokens: 8192,
    billing: { credits: i ? 'x0.30' : 'x0.00', free: !i },
    reasoning: { supports: true, supportedEfforts: i ? ['low', 'high', 'max'] : ['high'], defaultEffort: 'high', canDisableThinking: !!i },
  }))
  catalog.set(entries, 'live', Date.now())
  const calls = []
  const client = {
    async chatStream(_, body) {
      calls.push(JSON.parse(body))
      const tool = calls.length === 2
      const answer = tool ? { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function',
        function: { name: 'lookup', arguments: '{}' } }] } : { role: 'assistant', content: 'ok' }
      const data = [answer, {}].map((delta, i) =>
        'data: ' + JSON.stringify({ id: 'demo', model: 'demo', choices: [{ index: 0, delta, finish_reason: i ? (tool ? 'tool_calls' : 'stop') : null }] }) + '\n\n').join('')
      return { ok: true, response: new Response(data + 'data: [DONE]\n\n') }
    },
  }
  const shim = createWorkBuddyShim({ store: { resolve: async () => ({}) }, client, catalog,
    prepareBody: variant.region === 'global' ? prepareInternationalChatBody : prepareChatBody })
  try {
    assert.ok(await shim.ready)
    let budget
    const built = createWorkBuddyAdapter({ shim, catalog, providerId: provider, displayName: variant.displayName,
      resolveAttachments: () => ({ async readImageRequest(ref, target) {
        budget = target
        return { ...ref, data: Buffer.from('test'), bytes: 4 }
      } }),
    })
    const { adapter } = built
    const models = await adapter.listModels(provider)
    assert.equal(models.length, 2)
    assert.match(models[0].name, /x0\.00/)
    assert.match(models[1].name, /x0\.30/)
    for (const { id } of models) {
      const info = await adapter.resolveModel(provider, id)
      assert.equal(info.context.contextWindow, id.startsWith('hy') ? 300000 : 1048576)
      assert.deepEqual(info.reasoning.efforts.map(e => e.id), id.startsWith('hy') ? ['high'] : ['off', 'low', 'high', 'max'])
      const call = await adapter.prepareCall(provider, id)
      const chunks = []
      for await (const chunk of call.stream({ provider, model: id, reasoningEffort: id.startsWith('hy') ? 'high' : 'low',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }, { type: 'image', attachment: image }] }],
        tools: [{ name: 'lookup', description: 'test', parameters: { type: 'object', properties: {} } }],
      })) chunks.push(chunk)
      assert.match(JSON.stringify(chunks), id.startsWith('hy') ? /ok/ : /"name":"lookup"/)
      const body = calls.at(-1)
      assert.equal(body.reasoning_effort, id.startsWith('hy') ? 'high' : 'low')
      assert.equal(body.tools[0].function.name, 'lookup')
      assert.match(JSON.stringify(body.messages), /image_url/)
      assert.ok(Number.isFinite((budget.maxImageBytes ?? budget.maxBytes)) && (budget.maxImageBytes ?? budget.maxBytes) > 0, JSON.stringify(budget))
    }
    const message = [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }]
    const send = async (model, reasoningEffort) => {
      const call = await adapter.prepareCall(provider, model)
      for await (const _ of call.stream({ provider, model, reasoningEffort, messages: message })) { /* drain */ }
      return calls.at(-1).reasoning_effort
    }
    assert.equal(await send(entries[0].id), 'high')
    assert.equal(await send(entries[1].id, 'off'), undefined)
    assert.equal(await send(entries[1].id, 'max'), 'max')
    catalog.set([...entries, { ...entries[0], id: 'basic', reasoning: undefined },
      { ...entries[0], id: 'medium-only', reasoning: { supports: true, supportedEfforts: ['medium'], defaultEffort: 'medium' } }], 'live')
    built.invalidate()
    assert.equal(await send('basic'), undefined)
    assert.equal(await send('medium-only'), 'medium')
    catalog.set(entries, 'live')
    built.invalidate()
    // A stream that breaks after a partial answer must not look complete.
    let failed = 0
    const broken = createWorkBuddyShim({ catalog, store: { resolve: async () => ({}) },
      onRequestFailure: () => failed++,
      client: { async chatStream() {
        return { ok: true, response: new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(Buffer.from('data: partial\n\n'))
            setTimeout(() => controller.error(new Error('gateway disconnected')), 30)
          },
        })) }
      } },
    })
    try {
      await broken.ready
      await assert.rejects(async () => {
        const response = await fetch(broken.baseUrl() + '/v1/chat/completions', {
          method: 'POST', headers: { authorization: 'Bearer ' + broken.token(), 'content-type': 'application/json' },
          body: JSON.stringify({ model: entries[0].id, stream: true, messages: [{ role: 'user', content: 'test' }] }),
        })
        await response.text()
      }, /terminated|fetch failed/)
      assert.equal(failed, 1)
    } finally { await broken.close() }
    catalog.setDisabledModels([entries[0].id])
    built.invalidate()
    assert.equal((await adapter.listModels(provider)).length, 1)
  } finally { await shim.close() }
}

// Exercise real registry methods with a minimal Cordis lifecycle and fake gateway.
const { mkdtempSync, rmSync } = await import('node:fs')
const { tmpdir } = await import('node:os')
const { Readable } = await import('node:stream')
const scratch = mkdtempSync(resolve(tmpdir(), 'wb-host-'))
process.env.DSH_HOME = scratch
process.env.DSH_WORKBUDDY_DATA_DIR = resolve(scratch, 'connector')
const { apply, VariantRuntime } = await import('../lib/index.js')
const { WorkBuddyUpstreamClient } = await import('../lib/upstream.js')
const { LlmRuntime } = await import(pathToFileURL(resolve(root, 'node_modules/@deepseek-ai/dsh-llm/lib/index.js')))
const { WorkBuddyCredentialStore } = await import('../lib/auth.js')
globalThis.fetch = async () => { throw new Error('Unexpected network access') }
WorkBuddyUpstreamClient.prototype.fetchModels = async c => [{ id: c.uid, name: c.uid,
  contextWindow: 100000, maxTokens: 4096, billing: { credits: 'x0.00' } }]
WorkBuddyUpstreamClient.prototype.fetchCredits = async () => ({ total: 42 })
const fixture = (variant, uid) => ({ uid, region: variant.region, domain: variant.region === 'cn' ? 'codebuddy.cn' : 'workbuddy.ai',
  expiresAtMs: Date.now() + 3600000, accessToken: 'fixture', refreshToken: 'fixture', source: 'login' })
try {
  for (const variant of WORKBUDDY_VARIANTS) {
    const store = new WorkBuddyCredentialStore({ variant, dataDir: process.env.DSH_WORKBUDDY_DATA_DIR })
    await store.save(fixture(variant, 'first'))
    await store.save(fixture(variant, 'second'))
  }
  for (const conflict of [false, true]) {
    const routes = new Map()
    const disposers = []
    const ctx = {
      events: { dispatch: () => [] }, emit() {}, get() {}, inject: (_, attach) => attach(ctx),
      effect(fn) {
        const value = fn()
        const cleanup = value?.next ? value.next().value : value
        let active = true
        const dispose = () => {
          if (!active) return
          active = false
          return cleanup?.()
        }
        disposers.push(dispose)
        return dispose
      },
      webServer: { register({ path, handler }) {
        routes.set(path.split('/').at(-1), handler)
        return () => routes.delete(path.split('/').at(-1))
      } },
    }
    const llm = ctx.llm = Object.assign(Object.create(LlmRuntime.prototype), {
      ctx, adapters: new Map(), directory: new Map(), discoveries: new Map(),
    })
    if (conflict) llm.adapters.set('workbuddy', {})
    const request = (path, body, key) => new Promise((done, fail) => {
      const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
      req.method = body ? 'POST' : 'GET'
      req.headers = { host: 'localhost', 'x-dsh-workbuddy-connect-key': key }
      const res = { statusCode: 200, writeHead(code) { this.statusCode = code }, end(data) {
        if (this.statusCode >= 400) return fail(new Error(path + ' ' + this.statusCode))
        done(data ? JSON.parse(data) : undefined)
      } }
      Promise.resolve(routes.get(path)(req, res)).catch(fail)
    })
    try {
      await apply(ctx)
      await new Promise(resolve => setImmediate(resolve))
      const status = await request('status')
      const provider = 'workbuddy-global'
      assert.equal(status.variants[provider].available, true)
      assert.equal(status.variants.workbuddy.issue, conflict ? 'registration' : undefined)
      assert.equal(llm.providerRetryPolicy(provider).maxRetries, 1)
      assert.equal((await llm.listModels(provider)).length, 1)
      if (!conflict) {
        const model = (await llm.listModels(provider))[0].id
        await request('models', { action: 'set-model', provider, model, enabled: false }, status.modelsKey)
        assert.equal((await llm.listModels(provider)).length, 0)
        await request('models', { action: 'set-all', provider, enabled: true }, status.modelsKey)
        const other = status.variants[provider].accounts.find(a => !a.active)
        assert.ok((await request('accounts', { action: 'activate', provider, hash: other.hash }, status.accountsKey)).ok)
        assert.notEqual((await llm.listModels(provider))[0].id, model)
        assert.equal((await llm.listModels('workbuddy'))[0].id, model)
      }
      const fetchModels = WorkBuddyUpstreamClient.prototype.fetchModels
      WorkBuddyUpstreamClient.prototype.fetchModels = async () => {
        throw new Error('Bearer privateValue refreshToken=privateValue user@example.org')
      }
      await request('models', { action: 'refresh', provider }, status.modelsKey)
      const stale = (await request('status')).variants[provider]
      assert.equal(stale.issue, 'catalog')
      assert.equal(stale.available, true)
      assert.doesNotMatch(stale.catalog.error, /privateValue|user@example/)
      WorkBuddyUpstreamClient.prototype.fetchModels = fetchModels
      await request('models', { action: 'refresh', provider }, status.modelsKey)
      assert.equal((await request('status')).variants[provider].issue, undefined)
      const original = VariantRuntime.prototype.status
      VariantRuntime.prototype.status = function () {
        if (this.variant.region === 'cn') throw new Error('private detail')
        return original.call(this)
      }
      const partial = await request('status')
      VariantRuntime.prototype.status = original
      assert.equal(partial.variants.workbuddy.issue, 'status')
      assert.equal(partial.variants[provider].available, true)
      assert.ok(!JSON.stringify(partial).includes('private detail'))
    } finally {
      for (const dispose of disposers.reverse()) await dispose()
      assert.equal(routes.size, 0)
      assert.equal(llm.adapters.size, conflict ? 1 : 0)
    }
  }
} finally { rmSync(scratch, { recursive: true, force: true }) }
console.log('PASS: both routes, images, streaming, tools, model filters, accounts, isolation and restart')
