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
      assert.equal(info.context.contextWindow, 300000)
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
    // Reproduce a long replay through the actual pi-ai serializer and shim.
    // Only the output cap may change. The visible answer and native reasoning
    // must still reach the wire, and caller-selected limits must survive.
    const model = entries[1].id
    const reasoning = 'r'.repeat(1_250_000)
    const history = { role: 'assistant', source: { kind: 'model', provider: 'workbuddy', model,
      replayState: {
        response: { kind: 'pi-ai', version: 2, provider: 'workbuddy', api: 'openai-completions', model, stopReason: 'stop' },
        blocks: [{ type: 'reasoning', thinkingSignature: 'reasoning_content' }, { type: 'text' }],
      } }, content: [{ type: 'reasoning', text: reasoning }, { type: 'text', text: 'visible' }] }
    const messages = [...message, history, ...message]
    const prepared = await adapter.prepareCall(provider, model)
    const replay = async (input, opts = {}, direct = false) => {
      const chunks = []
      const stream = direct ? adapter : prepared
      for await (const chunk of stream.stream({ provider, model, messages: input, ...opts })) chunks.push(chunk)
      return chunks.at(-1)
    }
    await replay(messages)
    assert.equal(calls.at(-1).max_tokens, 8192)
    const answer = calls.at(-1).messages.find(m => m.role === 'assistant')
    assert.equal(answer.content, 'visible')
    assert.equal(answer.reasoning_content?.length, reasoning.length)
    await replay(messages, { maxTokens: 4096, purpose: 'compaction' }, true)
    assert.equal(calls.at(-1).max_tokens, 4096)
    await replay(messages, { maxTokens: 1 })
    assert.equal(calls.at(-1).max_tokens, 1)
    if (version('@earendil-works/pi-ai').startsWith('1.')) {
      // A cross-region replay falls back to foreign history. Current pi-ai
      // drops that thinking before serialization, even for non-Flash models.
      const foreign = { ...history, source: { kind: 'model', provider: 'workbuddy-global', model } }
      await replay([...message, foreign, ...message], { model: entries[0].id }, true)
      assert.equal(calls.at(-1).max_tokens, 8192)
      assert.equal(calls.at(-1).messages.find(m => m.role === 'assistant').content, 'visible')
    }
    const before = calls.length
    const overflow = await replay([{ role: 'user', content: [{ type: 'text', text: reasoning }] }])
    assert.match(JSON.stringify(overflow), /CONTEXT_WINDOW_EXCEEDED/)
    assert.equal(calls.length, before)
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
      const prefs = await request('preferences')
      assert.deepEqual(prefs.preferences, { showSidebarPanel: !conflict }, 'default on, persisted off after restart')
      assert.ok(prefs.preferencesKey)
      const change = { action: 'set', showSidebarPanel: conflict }
      await assert.rejects(request('preferences', change, status.modelsKey), /403/)
      await assert.rejects(request('preferences', { ...change, showSidebarPanel: 'false' }, prefs.preferencesKey), /400/)
      assert.equal((await request('preferences', change, prefs.preferencesKey)).ok, true)
      assert.equal((await request('preferences')).preferences.showSidebarPanel, conflict)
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

// Login state machine: one in-flight poll per state, a new login supersedes the
// old one, and a cancelled or switched-away attempt never writes a credential.
{
  const { WorkBuddyLoginClient } = await import('../lib/auth.js')
  const { mkdtempSync, readdirSync, readFileSync } = await import('node:fs')
  const scratch2 = mkdtempSync(resolve(tmpdir(), 'wb-login-'))
  process.env.DSH_WORKBUDDY_DATA_DIR = resolve(scratch2, 'connector')
  const routes = new Map()
  const disposers = []
  const ctx = {
    events: { dispatch: () => [] }, emit() {}, get() {}, inject: (_, attach) => attach(ctx),
    effect(fn) {
      const value = fn()
      const cleanup = value?.next ? value.next().value : value
      let active = true
      const dispose = () => { if (!active) return; active = false; return cleanup?.() }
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
  const originalBegin = WorkBuddyLoginClient.prototype.begin
  const originalPoll = WorkBuddyLoginClient.prototype.poll
  let stateCounter = 0
  let pollCalls = 0
  let pendingPoll = Promise.withResolvers()
  let started = Promise.withResolvers()
  let nextPollResult = undefined
  WorkBuddyLoginClient.prototype.begin = async function () {
    stateCounter += 1
    return { state: `state-${stateCounter}`, authUrl: `https://example.test/login?state=state-${stateCounter}`, region: 'cn' }
  }
  WorkBuddyLoginClient.prototype.poll = async function (attempt) {
    pollCalls += 1
    if (nextPollResult !== undefined) return nextPollResult(attempt)
    started.resolve()
    return pendingPoll.promise
  }
  const complete = attempt => ({
    status: 'complete',
    tokens: { accessToken: `access-${attempt.state}`, refreshToken: 'refresh', expiresInSec: 3600, domain: 'www.codebuddy.cn' },
    account: { uid: 'login-uid', nickname: '登录账号' },
    diagnostic: { httpStatus: 200 },
  })
  try {
    await apply(ctx)
    const status = await request('status')
    const provider = 'workbuddy'
    // Start two concurrent polls of one attempt: the token endpoint is hit once
    // and both HTTP requests receive the same pending outcome.
    const begin = await request('login', { action: 'begin', provider }, status.loginKey)
    const a = request('login', { action: 'poll', provider, state: begin.state }, status.loginKey)
    const b = request('login', { action: 'poll', provider, state: begin.state }, status.loginKey)
    await started.promise
    await new Promise(r => setTimeout(r, 20))
    assert.equal(pollCalls, 1, 'concurrent polls of one state called the token endpoint more than once')
    pendingPoll.resolve({ status: 'pending', diagnostic: { httpStatus: 200 } })
    const [ra, rb] = await Promise.all([a, b])
    assert.equal(ra.status, 'pending')
    assert.equal(rb.status, 'pending')
    assert.equal(JSON.stringify([ra, rb]).includes('access-'), false)

    // A pending answer is NOT an outcome: the next poll must ask upstream again.
    // Caching "pending" made every later poll answer from memory, so the card
    // stayed on "等待授权中" with "1 次轮询" forever even after the human signed in.
    nextPollResult = attempt => ({ status: 'pending', diagnostic: { httpStatus: 200, code: 11217 } })
    const afterPending = await request('login', { action: 'poll', provider, state: begin.state }, status.loginKey)
    assert.equal(afterPending.status, 'pending')
    assert.equal(pollCalls, 2, 'a pending poll was answered from cache instead of asking upstream again')

    // Cancel while a poll is in flight: the late complete must not be stored.
    pendingPoll = Promise.withResolvers()
    started = Promise.withResolvers()
    const begin2 = await request('login', { action: 'begin', provider }, status.loginKey)
    nextPollResult = attempt => {
      pollCalls += 1
      started.resolve()
      return pendingPoll.promise
    }
    const inFlight = request('login', { action: 'poll', provider, state: begin2.state }, status.loginKey)
    await started.promise
    await request('login', { action: 'cancel', provider, state: begin2.state }, status.loginKey)
    pendingPoll.resolve(complete(begin2))
    const cancelled = await inFlight
    assert.notEqual(cancelled.status, 'complete', 'a cancelled attempt still reported complete')
    const afterCancel = await request('status')
    assert.equal(afterCancel.variants[provider].auth.state, 'signed-out', 'a cancelled attempt wrote a credential')

    // A newer begin supersedes an older in-flight poll; its late complete is dropped.
    pendingPoll = Promise.withResolvers()
    started = Promise.withResolvers()
    nextPollResult = undefined
    const oldBegin = await request('login', { action: 'begin', provider }, status.loginKey)
    const oldPoll = request('login', { action: 'poll', provider, state: oldBegin.state }, status.loginKey)
    await started.promise
    const newBegin = await request('login', { action: 'begin', provider }, status.loginKey)
    pendingPoll.resolve(complete(oldBegin))
    const superseded = await oldPoll
    assert.notEqual(superseded.status, 'complete', 'a superseded attempt still reported complete')
    const afterSupersede = await request('status')
    assert.equal(afterSupersede.variants[provider].auth.state, 'signed-out', 'a superseded attempt wrote a credential')
    assert.equal(JSON.stringify(superseded).includes('access-'), false, 'superseded response leaked a token')

    // The new attempt completes and its credential is stored and active.
    nextPollResult = attempt => complete(attempt)
    const done = await request('login', { action: 'poll', provider, state: newBegin.state }, status.loginKey)
    assert.equal(done.status, 'complete')
    const signedIn = await request('status')
    assert.equal(signedIn.variants[provider].auth.state, 'signed-in')
    assert.equal(signedIn.variants[provider].auth.nickname, '登录账号')
    // Repeating the poll after completion must not re-store or call the upstream again.
    const before = pollCalls
    const again = await request('login', { action: 'poll', provider, state: newBegin.state }, status.loginKey)
    assert.equal(again.status, 'complete')
    assert.equal(pollCalls, before, 'a completed poll was exchanged twice')
    assert.equal(JSON.stringify(again).includes('access-'), false, 'completed response leaked a token')
    const expectedHash = signedIn.variants[provider].accounts[0].hash
    const targeted = await request('login', { action: 'begin', provider, expectedHash }, status.loginKey)
    nextPollResult = attempt => ({ ...complete(attempt), account: { uid: 'wrong-user' } })
    const mismatch = await request('login', { action: 'poll', provider, state: targeted.state }, status.loginKey)
    assert.equal(mismatch.error, 'account_mismatch')
    const kept = (await request('status')).variants[provider].accounts
    assert.equal(kept.length, 1)
    assert.equal(kept[0].hash, expectedHash)
    assert.equal(kept[0].active, true)
  } finally {
    WorkBuddyLoginClient.prototype.begin = originalBegin
    WorkBuddyLoginClient.prototype.poll = originalPoll
    for (const dispose of disposers.reverse()) await dispose()
    assert.equal(routes.size, 0)
    rmSync(scratch2, { recursive: true, force: true })
  }
}
console.log('PASS: login state machine (single-flight poll, supersede, cancel)')

// A stored access token can be refused while its refresh token still works.
// Switching accounts must not leave the card on a catalog/credit error, and a
// check-in of a non-active account must refresh that account only.
{
  const { WorkBuddyCredentialStore } = await import('../lib/auth.js')
  const scratch3 = mkdtempSync(resolve(tmpdir(), 'wb-refresh-'))
  process.env.DSH_WORKBUDDY_DATA_DIR = resolve(scratch3, 'connector')
  const routes = new Map()
  const disposers = []
  const ctx = {
    events: { dispatch: () => [] }, emit() {}, get() {}, inject: (_, attach) => attach(ctx),
    effect(fn) {
      const value = fn()
      const cleanup = value?.next ? value.next().value : value
      let active = true
      const dispose = () => { if (!active) return; active = false; return cleanup?.() }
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
  const originalModels = WorkBuddyUpstreamClient.prototype.fetchModels
  const originalCredits = WorkBuddyUpstreamClient.prototype.fetchCredits
  const originalRefresh = WorkBuddyUpstreamClient.prototype.refreshToken
  const originalCheckIn = WorkBuddyUpstreamClient.prototype.checkIn
  let refreshCalls = 0
  let modelCalls = []
  const unauthorized = () => Object.assign(new Error('workbuddy upstream returned non-JSON (http 401)'), { status: 401 })
  const variant = WORKBUDDY_VARIANTS.find(v => v.region === 'cn')
  const save = async (uid, token) => {
    const store = new WorkBuddyCredentialStore({ variant, dataDir: process.env.DSH_WORKBUDDY_DATA_DIR })
    await store.save({ uid, accessToken: token, refreshToken: `refresh-${uid}`, expiresAtMs: Date.now() + 3600_000, domain: 'www.codebuddy.cn', region: 'cn' })
  }
  try {
    await save('first', 'token-old-first')
    await save('second', 'token-old-second')
    WorkBuddyUpstreamClient.prototype.refreshToken = async (credential) => {
      refreshCalls += 1
      return { accessToken: `token-new-${credential.uid}`, refreshToken: `refresh-new-${credential.uid}`, expiresInSec: 3600 }
    }
    WorkBuddyUpstreamClient.prototype.fetchModels = async (credential) => {
      modelCalls.push(credential.accessToken)
      if (credential.accessToken.startsWith('token-old-')) throw unauthorized()
      return [{ id: `model-${credential.uid}`, name: `model-${credential.uid}`, contextWindow: 100000, maxTokens: 4096, billing: { credits: 'x0.00' } }]
    }
    WorkBuddyUpstreamClient.prototype.fetchCredits = async (credential) => {
      if (credential.accessToken.startsWith('token-old-')) throw unauthorized()
      return { total: 42 }
    }
    WorkBuddyUpstreamClient.prototype.checkIn = async (credential) => {
      if (credential.accessToken.startsWith('token-old-')) throw unauthorized()
      return { status: 'claimed', amount: 100 }
    }
    await apply(ctx)
    await new Promise(r => setTimeout(r, 30))
    const status = await request('status')
    const provider = 'workbuddy'
    // Startup refresh of the active account (second) hit 401, refreshed once,
    // and retried: the card must be healthy, not stuck on catalog error.
    assert.ok(refreshCalls >= 1, 'startup catalog/credits did not force a refresh after a 401')
    assert.equal(status.variants[provider].auth.state, 'signed-in')
    assert.equal(status.variants[provider].issue, undefined, 'a transient 401 left the variant with an issue: ' + status.variants[provider].issue)
    assert.equal(status.variants[provider].catalog.error, undefined)
    assert.equal(status.variants[provider].creditsError, null)
    assert.equal(status.variants[provider].credits.total, 42)
    assert.equal(status.variants[provider].catalog.models[0].id, 'model-second')
    // Now switch to the first account; its old token is refused too. The switch
    // must refresh the first account's token and show its catalog/credits.
    const first = status.variants[provider].accounts.find(a => a.nickname === undefined && !a.active)
    const target = status.variants[provider].accounts.find(a => !a.active)
    const before = refreshCalls
    assert.ok((await request('accounts', { action: 'activate', provider, hash: target.hash }, status.accountsKey)).ok)
    const switched = (await request('status')).variants[provider]
    assert.equal(switched.auth.state, 'signed-in')
    assert.equal(switched.issue, undefined, 'the switched-to account was left with an issue: ' + switched.issue)
    assert.equal(switched.catalog.models[0].id, `model-${target.hash === first?.hash ? 'first' : 'second'}`)
    assert.ok(refreshCalls > before, 'switching to an account with a refused access token did not refresh it')
    // Manual check-in refreshes the non-active account's own token and does not
    // change which account is active.
    await save('first', 'token-old-first')
    const activeBefore = (await request('status')).variants[provider].accounts.find(a => a.active)
    const outcome = await request('checkin', { action: 'now', provider }, status.checkInKey)
    assert.equal(outcome.ok, true)
    assert.ok(outcome.outcomes.some(o => o.status === 'claimed' && o.account?.id === target.hash), 'check-in did not refresh the non-active account: ' + JSON.stringify(outcome))
    const activeAfter = (await request('status')).variants[provider].accounts.find(a => a.active)
    assert.equal(activeAfter.hash, activeBefore.hash, 'check-in refresh changed the active account')
  } finally {
    WorkBuddyUpstreamClient.prototype.fetchModels = originalModels
    WorkBuddyUpstreamClient.prototype.fetchCredits = originalCredits
    WorkBuddyUpstreamClient.prototype.refreshToken = originalRefresh
    WorkBuddyUpstreamClient.prototype.checkIn = originalCheckIn
    for (const dispose of disposers.reverse()) await dispose()
    assert.equal(routes.size, 0)
    rmSync(scratch3, { recursive: true, force: true })
  }
}
console.log('PASS: 401 refresh on catalog, credits and per-account check-in')
