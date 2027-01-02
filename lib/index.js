/**
 * dsh-workbuddy-connect — host half.
 *
 * Registers a `workbuddy` and a `workbuddy-global` LLM provider whose models are
 * served by the WorkBuddy desktop products (CN: `copilot.tencent.com`;
 * international: `www.workbuddy.ai`).
 *
 * The upstream is a closed, client-shaped API: it gates on the User-Agent, it
 * refuses a body whose first message is not a system prompt, it rejects the
 * OpenAI-only `store` field, it accepts `tool_choice` only in its string form,
 * it answers `stream: true` only, and it wants a whole family of attribution
 * headers. None of that can live in the profile config, so the plugin owns the
 * wire format through a loopback shim: pi-ai speaks plain OpenAI-completions
 * to the shim, and the shim speaks WorkBuddy to the gateway.
 *
 * The credential is the plugin's own: a device-authorization login, obtained
 * by the settings card, refreshed on demand. Desktop import is optional.
 *
 * @module dsh-workbuddy-connect
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WorkBuddyCredentialStore, WorkBuddyLoginClient, readJsonFile, writeJsonAtomic } from './auth.js'
import { uidHashOf } from './accounts.js'
import { WorkBuddyCatalog, fallbackFor } from './catalog.js'
import { createWorkBuddyAdapter } from './adapter.js'
import { createWorkBuddyShim } from './shim.js'
import { CheckInScheduler, createCheckInStore, isPastCheckinTime, normalizeCheckinMinute } from './checkin.js'
import { WorkBuddyUpstreamClient, prepareChatBody, prepareInternationalChatBody, rateIsPaid, realmOf, regionOf } from './upstream.js'
import { readDesktopCredential, readDesktopCredentials, findDesktopExecutable } from './atrest.js'
import { workbuddyPluginDataDir, workbuddyStateDir } from './paths.js'
import { readPreferences, writePreferences } from './preferences.js'
import { WORKBUDDY_VARIANTS, variantFor } from './variants.js'

export const name = 'llm-workbuddy'
export const inject = ['llm']

/**
 * The version the card shows, read from the package manifest.
 *
 * A second literal beside `package.json` drifts the moment one is bumped and
 * the other is not, and the card then reports a version the installed files do
 * not have. Reading the manifest keeps the two the same by construction; the
 * fallback covers a host that loads this module from outside a package.
 */
const PLUGIN_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  } catch {
    return '0.0.0'
  }
})()

/** How often the model catalog is refreshed from the upstream. */
const CATALOG_REFRESH_MS = 30 * 60_000

/** Base path of this plugin's same-origin card routes. */
const ROUTE_BASE = '/plugins/dsh-workbuddy-connect'

/**
 * Per-process control keys, minted once so a fiber hot-reload does not 403 the
 * open card.
 */
let processKeys
function controlKeys() {
  processKeys ??= {
    login: randomBytes(24).toString('hex'),
    models: randomBytes(24).toString('hex'),
    auth: randomBytes(24).toString('hex'),
    accounts: randomBytes(24).toString('hex'),
    checkIn: randomBytes(24).toString('hex'),
    preferences: randomBytes(24).toString('hex'),
  }
  return processKeys
}

/**
 * The guard every state-changing card route shares: a loopback Host and
 * Origin, plus the in-process key the card receives with its status document.
 *
 * Loopback alone is *not* authentication — any local process can address
 * `127.0.0.1`, and these routes write a credential to disk.
 */
function localRequest(req) {
  const host = req.headers.host
  if (typeof host !== 'string' || !/^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(host)) return false
  const origin = req.headers.origin
  if (origin !== undefined && !/^https?:\/\/(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(String(origin))) return false
  return true
}

function routeGuard(req, key) {
  if (!localRequest(req)) return false
  const presented = req.headers['x-dsh-workbuddy-connect-key']
  if (typeof presented !== 'string') return false
  const a = Buffer.from(presented)
  const b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Read a route body with a hard ceiling. */
async function readRouteBody(req, limit = 65536) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > limit) return undefined
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Strip token-like content from a message before it reaches the browser. */
function safeMessage(error) {
  return (error instanceof Error ? error.message : String(error))
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gu, '[redacted token]')
    .replace(/(\b(?:code|token|pat)=)[^&\s]+/giu, '$1[redacted]')
    .replace(/\bBearer\s+[^\s,]+/giu, 'Bearer [redacted]')
    .replace(/((?:access[_-]?token|refresh[_-]?token|api[_-]?key|password|token)["']?\s*[:=]\s*["']?)[^"'\s,}&]+/giu, '$1[redacted]')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu, '[redacted email]')
    .slice(0, 500)
}

/**
 * Whether an upstream call was refused because the access token is no longer
 * accepted (HTTP 401). `status` is set by the upstream client; the message
 * check covers older error shapes and the credential store's wrapped errors.
 */
function isUnauthorized(error) {
  if (error?.status === 401) return true
  return /\(http 401\)/i.test(error instanceof Error ? error.message : String(error ?? ''))
}

/**
 * One variant's whole runtime: credential store, catalog, upstream client,
 * shim, and adapter.
 *
 * The pieces are per variant rather than per plugin because the two products
 * disagree about almost everything: which upstream realm a credential belongs
 * to, which catalog document answers, which chat path is served, and which
 * credential file is written. Sharing one instance would mean every one of
 * those decisions carried a variant parameter.
 */
class VariantRuntime {
  /**
   * @param {object} variant The variant descriptor.
   * @param {object} options Constructor dependencies.
   */
  constructor(variant, options) {
    this.accountEpoch = 0
    this.variant = variant
    this.logger = options.logger
    this.dataDir = options.dataDir
    this.stateDir = options.stateDir
    this.client = options.client
    this.login = options.login
    this.onChange = options.onChange
    /** Pending login attempts, keyed by the upstream's state string. */
    this.attempts = new Map()
    /** Bumped by every begin/cancel; a late poll from an older generation is dropped. */
    this.loginGeneration = 0

    this.catalog = new WorkBuddyCatalog({ region: variant.region, initial: fallbackFor(variant.region) })
    this.store = new WorkBuddyCredentialStore({
      variant,
      // `dataDir` MUST be passed through. The store falls back to the *discovered
      // profile's* directory when it is not told where to live, so omitting it
      // makes a runtime constructed against any other directory write its
      // credentials into the real profile — and, because saving claims the active
      // slot, re-point that profile's active account. That is exactly how a test
      // run against a temporary directory signed the real account out.
      dataDir: this.dataDir,
      refresh: credential => this.client.refreshToken(credential),
    })
    this.settings = readJsonFile(join(this.dataDir, variant.settingsFilename)) ?? {}
    if (Array.isArray(this.settings.disabledModels)) this.catalog.setDisabledModels(this.settings.disabledModels)
    if (this.settings.useMaximumContextWindow === true) this.catalog.setUseMaximumContextWindow(true)
    /**
     * Daily check-in settings. Off by default: it is a write operation against
     * the user's account, so nothing is claimed until they opt in.
     */
    this.checkInEnabled = this.settings.checkInEnabled === true
    this.checkInMinute = normalizeCheckinMinute(this.settings.checkInMinute)
    this.credits = undefined
    this.creditsError = undefined
    /**
     * Whether the upstream has refused this credential since the last
     * successful call.
     *
     * The desktop app rotates its own session behind the plugin's back, so a
     * stored token can go stale while the card still reads "signed in". The
     * upstream saying so is the only reliable signal, and the card needs it:
     * without it the user sees a stale badge and an unexplained 401.
     */
    this.sessionStale = false
    /**
     * The upstream's own explanation while it has this account restricted.
     *
     * A restriction is not a dead session: the credential is valid and
     * re-authenticating changes nothing (measured 2026-11-08 — a token minted
     * seconds earlier was refused, and the official desktop app was refused on
     * the same account). Only an appeal lifts it, so the card says that
     * instead of offering the "import the desktop session" fix.
     */
    this.accountRestricted = undefined
  }

  /** Record that the upstream refused the stored credential. */
  markSessionStale() {
    if (this.sessionStale) return
    this.sessionStale = true
    this.onChange?.()
  }

  /** Forget a stale-session mark, after a call the upstream accepted. */
  markSessionFresh() {
    if (!this.sessionStale) return
    this.sessionStale = false
    this.onChange?.()
  }

  /** Record that the upstream restricted this account, keeping its own words. */
  markAccountRestricted(reason) {
    if (this.accountRestricted === reason) return
    this.accountRestricted = safeMessage(reason)
    this.onChange?.()
  }

  /** Forget a restriction mark, after a call the upstream accepted. */
  markAccountFresh() {
    if (this.accountRestricted === undefined) return
    this.accountRestricted = undefined
    this.onChange?.()
  }

  /** The saved-catalog path for this variant. */
  catalogPath() {
    return join(this.stateDir, this.variant.catalogFilename)
  }

  /** The settings path for this variant. */
  settingsPath() {
    return join(this.dataDir, this.variant.settingsFilename)
  }

  /** Persist the settings this variant owns. */
  saveSettings() {
    writeJsonAtomic(this.settingsPath(), {
      version: 1,
      disabledModels: this.catalog.disabledModels(),
      useMaximumContextWindow: this.catalog.useMaximumContextWindow === true,
      checkInEnabled: this.checkInEnabled === true,
      checkInMinute: this.checkInMinute,
    })
  }

  /**
   * Seed the catalog from the account's last successful live list, so a
   * restart serves the same roster the account actually had.
   */
  async seedFromSavedCatalog() {
    const saved = readJsonFile(this.catalogPath())
    if (!Array.isArray(saved?.models) || saved.models.length === 0) return
    if (saved.accountHash && saved.accountHash !== await this.store.accounts.activeHash()) return
    this.catalog.set(saved.models, 'saved', saved.fetchedAtMs)
  }

  // Never let an older account's in-flight fetch overwrite the active one.
  async changeAccount(signedIn) {
    this.accountEpoch++
    this.sessionStale = false
    this.accountRestricted = undefined
    this.requestFailed = false
    this.credits = undefined
    this.creditsError = undefined
    this.catalog.lastError = undefined
    this.catalog.set(fallbackFor(this.variant.region), 'fallback')
    this.catalog.fetchedAtMs = undefined
    this.catalog.setVisible(signedIn)
    this.onChange?.()
    if (signedIn) await Promise.all([this.refreshCatalog(), this.refreshCredits()])
  }

  /**
   * Refresh the model catalog from the upstream.
   *
   * The three-level degradation is explicit: a successful fetch becomes
   * `live`, a failure leaves whatever was in force (saved or fallback) and
   * records the reason, so the card can say which one the user is looking at.
   */
  async refreshCatalog() {
    const epoch = this.accountEpoch
    let renewed = false
    try {
      let credential = await this.store.resolve()
      let models
      try {
        models = await this.client.fetchModels(credential)
      } catch (error) {
        // A stored access token can be refused while the refresh token still
        // works. Switching accounts or restoring a session must therefore not
        // leave the card stuck on a catalog error: renew this same account once
        // and retry. The epoch check keeps a late answer from another account.
        if (!isUnauthorized(error) || epoch !== this.accountEpoch) throw error
        this.store.traceSession(credential, 'catalog-401')
        renewed = true
        credential = await this.store.forceRefresh(credential)
        if (epoch !== this.accountEpoch) return false
        models = await this.client.fetchModels(credential)
      }
      if (epoch !== this.accountEpoch) return false
      // The rows are stored RAW: a promotion is re-derived on every read
      // (it is time-boxed, so a cached "Free now" must stop claiming itself
      // when the window closes). Applying it here as well would layer the
      // badge on twice — once by the fetch and once by every read.
      this.catalog.set(models, 'live', Date.now())
      this.catalog.lastError = undefined
      // A successful call with a renewed credential proves the session works
      // again; a stale mark left by an earlier failed attempt must not linger.
      if (renewed) this.markSessionFresh()
      this.onChange?.()
      writeJsonAtomic(this.catalogPath(), {
        version: 1,
        accountHash: uidHashOf(credential.uid),
        fetchedAtMs: this.catalog.fetchedAtMs,
        models,
      })
      return true
    } catch (error) {
      if (epoch !== this.accountEpoch) return false
      if (error?.refreshFailure === 'credential' || (renewed && isUnauthorized(error))) this.markSessionStale()
      this.catalog.lastError = safeMessage(error)
      this.logger?.warn?.(`dsh-workbuddy-connect: ${this.variant.displayName} catalog refresh failed`, safeMessage(error))
      return false
    }
  }

  /** Refresh the credit balance for the card. */
  async refreshCredits() {
    const epoch = this.accountEpoch
    let renewed = false
    try {
      let credential = await this.store.resolve()
      let credits
      try {
        credits = await this.client.fetchCredits(credential)
      } catch (error) {
        if (!isUnauthorized(error) || epoch !== this.accountEpoch) throw error
        this.store.traceSession(credential, 'credits-401')
        renewed = true
        credential = await this.store.forceRefresh(credential)
        if (epoch !== this.accountEpoch) return
        credits = await this.client.fetchCredits(credential)
      }
      if (epoch !== this.accountEpoch) return
      this.credits = credits
      this.creditsError = undefined
      if (renewed) this.markSessionFresh()
    } catch (error) {
      if (epoch !== this.accountEpoch) return
      if (error?.refreshFailure === 'credential' || (renewed && isUnauthorized(error))) this.markSessionStale()
      this.creditsError = safeMessage(error)
    }
  }

  /**
   * The status document this variant contributes to the card.
   *
   * Never throws: a status read must never be the thing that breaks the card.
   */
  async status() {
    const auth = await this.store.status()
    const signedIn = auth.state === 'signed-in'
    // A stored refresh token WorkBuddy already revoked cannot be renewed. The
    // access token may still be usable until its own expiry; only a credential
    // that can no longer be used is a dead session for the card.
    let revoked = false
    try {
      const credential = await this.store.current()
      revoked = credential !== undefined && this.store.isRefused(credential)
        && credential.expiresAtMs <= Date.now() + 30_000
    } catch {}
    const issue = this.registrationFailed ? 'registration'
      : this.shimFailed ? 'loopback'
      : this.directoryFailed ? 'directory'
      : auth.reason ? 'credentials'
      : !signedIn ? undefined
      : this.accountRestricted ? 'restricted'
      : revoked || this.sessionStale ? 'session'
      : this.requestFailed ? 'upstream'
      : this.catalog.lastError ? 'catalog' : undefined
    // The account list is a summary (no tokens, no full uid — see
    // WorkBuddyAccountStore#list) plus the count, which is what the card needs to
    // decide whether a switcher is worth showing at all.
    let accounts = []
    try {
      accounts = []
      for (const account of await this.store.accounts.list()) {
        // "Revoked" is a stronger state than "expired": WorkBuddy refused the
        // refresh token, so the account stays listed but cannot be renewed.
        let revoked = false
        try {
          const credential = await this.store.accounts.credential(account.hash)
          revoked = credential !== undefined && this.store.isRefused(credential)

        } catch {}
        accounts.push({
          uidShort: account.uidShort,
          hash: account.hash,
          ...account.nickname === undefined ? {} : { nickname: account.nickname },
          expired: account.expired,
          revoked,
          active: account.active,
        })
      }
    } catch {
      // An unreadable account list is not worth failing the card over: it
      // degrades to "no switcher", which is the pre-upgrade behaviour.
      accounts = []
    }
    // `catalog.all()` already re-derives the current promotion; applying it a
    // second time here would repeat its badge.
    const disabled = this.catalog.disabledModels()
    const models = this.catalog.all().map(current => ({
      id: current.id,
      name: current.name,
      contextWindow: current.contextWindow,
      maxTokens: current.maxTokens,
      defaultContextWindow: current.defaultContextWindow,
      supportedContextWindows: current.supportedContextWindows,
      supportsImages: current.supportsImages === true,
      free: current.billing?.free === true,
      // "Does this model draw on the credit balance". Re-derived from the
      // stored rate rather than read back as a flag: the saved catalog holds
      // records written by whatever version produced them, and one written
      // before this flag existed has no `paid` key — reading it would report
      // every rated model as free. See rateIsPaid.
      paid: rateIsPaid(current.billing),
      rate: current.billing?.rateUnknown === true ? null : current.billing?.credits,
      rateUnknown: current.billing?.rateUnknown === true,
      badges: current.billing?.badges ?? [],
      efforts: current.reasoning?.supportedEfforts ?? [],
      enabled: !disabled.includes(current.id),
    }))
    return {
      provider: this.variant.id,
      displayName: this.variant.displayName,
      appName: this.variant.appName,
      region: this.variant.region,
      signInUrl: this.variant.signInUrl,
      // Whether the desktop app is installed, so the card can offer the
      // one-click import. The check is a few `existsSync` calls — it never
      // spawns the app, so it is cheap enough for a status poll.
      desktopAvailable: findDesktopExecutable() !== undefined,
      available: signedIn && !this.registrationFailed && !this.shimFailed && !this.sessionStale
        && !this.accountRestricted && models.some(model => model.enabled),
      issue,
      auth: { ...auth, ...(auth.reason ? { reason: safeMessage(auth.reason) } : {}), sessionStale: this.sessionStale || revoked, revoked, accountRestricted: this.accountRestricted },
      accounts,
      checkIn: {
        enabled: this.checkInEnabled === true,
        minuteOfDay: this.checkInMinute,
        pastTime: isPastCheckinTime(this.checkInMinute),
        nextRunAtMs: this.checkInScheduler?.nextRunAt(this.variant.id) ?? null,
        record: (() => {
          const record = this.checkInStore?.read(this.variant.id)
          if (!record?.logs) return record ?? null
          return { ...record, logs: record.logs.map(log => log.message
            ? { ...log, message: safeMessage(log.message) } : log) }
        })(),
      },
      catalog: {
        source: this.catalog.source,
        fetchedAt: this.catalog.fetchedAtMs,
        error: this.catalog.lastError,
        models,
      },
      credits: this.credits ?? null,
      creditsError: this.creditsError ?? null,
      useMaximumContextWindow: this.catalog.useMaximumContextWindow === true,
    }
  }
}

/**
 * Start the providers: one runtime, one shim and one adapter per variant.
 *
 * An empty catalog hides the model group in DSH's picker, which is how a
 * provider with nothing to serve disappears without touching registration.
 */
export async function apply(ctx, config = {}) {
  const dataDir = workbuddyPluginDataDir()
  const stateDir = workbuddyStateDir()
  const client = new WorkBuddyUpstreamClient()
  const login = new WorkBuddyLoginClient()
  const { login: loginKey, models: modelsKey, auth: authKey, accounts: accountsKey, checkIn: checkInKey, preferences: preferencesKey } = controlKeys()

  const runtimes = new Map()
  const adapters = new Map()
  const shims = new Map()
  const disposers = []

  /** Re-snapshot every adapter after a catalog change. */
  const refresh = () => {
    for (const built of adapters.values()) built.invalidate()
    ctx.emit('llm/adapters-updated')
  }

  for (const variant of WORKBUDDY_VARIANTS) {
    const runtime = new VariantRuntime(variant, {
      logger: ctx.logger,
      dataDir,
      stateDir,
      client,
      login,
      onChange: refresh,
    })
    // Daily check-in: records live in one file shared by both variants; the
    // scheduler performs a claim only after the user opts in.
    runtime.checkInStore = createCheckInStore(dataDir)
    runtime.checkInScheduler = new CheckInScheduler({
      store: runtime.checkInStore,
      isEnabled: (id) => {
        const rt = runtimes.get(id)
        return rt !== undefined && rt.checkInEnabled === true
      },
      targets: [{
        variantId: variant.id,
        minuteOfDay: () => runtime.checkInMinute,
        accounts: async () => {
          const list = await runtime.store.accounts.list()
          // The account store holds hashes, not credentials; resolve the active
          // ones through the store so a claim always uses a current token.
          return list.map(account => ({ hash: account.hash, nickname: account.nickname }))
        },
        checkIn: async (account) => {
          // Activating per account would contend with live traffic. Each check-in
          // uses its own credential, resolved directly from the account file.
          const credential = await runtime.store.accounts.credential(account.hash)
          if (credential === undefined) throw new Error('workbuddy: account credential is unavailable')
          try {
            return await client.checkIn(credential)
          } catch (error) {
            // One account's stale access token must not stop its claim: renew
            // that account once (write-back never changes the active pointer).
            if (!isUnauthorized(error)) throw error
            runtime.store.traceSession(credential, 'checkin-401')
            const refreshed = await runtime.store.forceRefresh(credential)
            return await client.checkIn(refreshed)
          }
        },
      }],
    })
    try {
      await runtime.seedFromSavedCatalog()
    } catch {
      runtime.catalog.lastError = 'Invalid saved catalog'
    }
    // A variant with no credential shows no models at all: offering the
    // compiled-in roster to a signed-out user would advertise models that can
    // only fail.
    const auth = await runtime.store.status().catch(() => ({ state: 'signed-out' }))
    runtime.catalog.setVisible(auth.state === 'signed-in')
    runtimes.set(variant.id, runtime)

    // The shim speaks to the upstream; the adapter speaks to the shim.
    const shim = createWorkBuddyShim({
      store: runtime.store,
      client,
      catalog: runtime.catalog,
      logger: ctx.logger,
      prepareBody: (raw, options) => (variant.region === 'global'
        ? prepareInternationalChatBody(raw, options)
        : prepareChatBody(raw, options)),
      defaultEffortFor: id => runtime.catalog.current().find(entry => entry.id === id)?.reasoning?.defaultEffort,
      // The upstream refusing the stored credential is the only trustworthy
      // signal that the session was rotated away; the card turns it into a
      // visible hint instead of a stale "signed in" badge.
      accountEpoch: () => runtime.accountEpoch,
      onRequestFailure: () => { runtime.requestFailed = true },
      onSessionDead: () => runtime.markSessionStale(),
      // A restriction is a different failure with a different fix, so it gets
      // its own mark rather than sharing the stale-session one.
      onAccountRestricted: reason => runtime.markAccountRestricted(reason),
      onSessionFresh: () => {
        runtime.requestFailed = false
        runtime.markSessionFresh()
        // An accepted call also proves a restriction is gone (an appeal, or a
        // restriction the upstream lifted on its own), so the warning must not
        // outlive the condition it describes.
        runtime.markAccountFresh()
      },
      // `DSH_WORKBUDDY_DUMP_BODY=/tmp/wb-body.json` records the exact request
      // this process sends, which is the only way to tell a body-shape refusal
      // from a credential one.
      ...process.env['DSH_WORKBUDDY_DUMP_BODY'] === undefined
        ? {}
        : { dumpBodyPath: process.env['DSH_WORKBUDDY_DUMP_BODY'] },
    })
    shims.set(variant.id, shim)

    try {
      const built = createWorkBuddyAdapter({
        shim,
        catalog: runtime.catalog,
        providerId: variant.id,
        displayName: variant.displayName,
        // The identity every model of this route advertises. It is shared across
        // the two regions on purpose — see `modelIdentityKeysOf`.
        modelIdentity: variant.modelIdentity,
        // Lazy service lookup: the adapter asks for the host's attachment
        // service only when a request actually carries an image.
        resolveAttachments: () => ctx.get('attachments'),
      })
      adapters.set(variant.id, built)
    } catch (error) {
      runtime.registrationFailed = true
      ctx.logger?.error?.(`dsh-workbuddy-connect: adapter initialization failed for ${variant.id}`, error)
    }
  }

  // Register both routes before starting network refreshes.
  for (const [id, built] of adapters) {
    try {
      const releaseAdapter = ctx.llm.registerAdapter([id], built.adapter)
      disposers.push(releaseAdapter)
    } catch (error) {
      runtimes.get(id).registrationFailed = true
      ctx.logger?.error?.(`dsh-workbuddy-connect: registerAdapter failed for ${id}`, error)
    }
  }
  for (const [id, runtime] of runtimes) {
    if (runtime.registrationFailed) continue
    try {
      const releaseDirectory = ctx.llm.registerConfigurableProviders([{
        provider: id,
        displayName: runtime.variant.displayName,
        settingsNs: ctx.fiber?.entry?.options?.id ?? id,
        settingsPath: [],
        declared: false,
      }])
      disposers.push(releaseDirectory)
    } catch (error) {
      runtime.directoryFailed = true
      ctx.logger?.error?.(`dsh-workbuddy-connect: provider settings failed for ${id}`, error)
    }
  }
  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        // A disposer that throws must not stop the others.
      }
    }
  })

  // The first catalog fetch runs in the background: serving starts on the
  // saved/built-in roster and upgrades to the live list when it lands.
  for (const runtime of runtimes.values()) {
    if (!runtime.catalog.isVisible()) continue
    void runtime.refreshCatalog()
    void runtime.refreshCredits()
    void runtime.store.renewSavedAccounts().catch(() => {})
  }
  // When the listen event lands (including the ephemeral-port fallback), the
  // descriptors' embedded baseUrl may have changed — re-snapshot them.
  for (const [id, shim] of shims) {
    void shim.ready.then(up => {
      runtimes.get(id).shimFailed = !up
      if (up) refresh()
    })
  }

  ctx.effect(() => {
    const timer = setInterval(() => {
      for (const runtime of runtimes.values()) {
        if (!runtime.catalog.isVisible()) continue
        void runtime.refreshCatalog()
        void runtime.refreshCredits()
        void runtime.store.renewSavedAccounts().catch(() => {})
      }
    }, CATALOG_REFRESH_MS)
    timer.unref?.()
    return () => clearInterval(timer)
  })

  //#region card routes
  const statusHandler = (req, res) => {
    if (req.method !== 'GET') {
      res.statusCode = 405
      res.end()
      return
    }
    if (!localRequest(req)) {
      res.statusCode = 403
      res.end()
      return
    }
    void (async () => {
      const variants = {}
      await Promise.all([...runtimes].map(async ([id, runtime]) => {
        try {
          variants[id] = await runtime.status()
        } catch {
          const { displayName, region, appName } = runtime.variant
          variants[id] = {
            provider: id, displayName, region, appName, available: false, issue: 'status',
            auth: { state: 'unavailable' }, accounts: [], catalog: { models: [] }, credits: null,
          }
        }
      }))
      const payload = JSON.stringify({
        status: 'ok',
        version: PLUGIN_VERSION,
        variants,
        loginKey,
        modelsKey,
        authKey,
        accountsKey,
        checkInKey,
      })
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(payload)
    })().catch(error => {
      ctx.logger?.warn?.('dsh-workbuddy-connect: status route failed', error)
      if (!res.headersSent) {
        res.statusCode = 500
        res.end()
      }
    })
  }


  /** Bounded diagnostics for a pending login: no token, state or cookie. */
  const loginDiagnostic = (attempt) => ({
    startedAtMs: attempt.startedAtMs,
    region: attempt.region,
    host: attempt.host,
    polls: attempt.polls ?? 0,
    ...attempt.lastDiagnostic ?? {},
  })

  const loginHandler = async (req, res) => {
    if (req.method !== 'POST' || !routeGuard(req, loginKey)) {
      res.statusCode = req.method === 'POST' ? 403 : 405
      res.end()
      return
    }
    const text = await readRouteBody(req)
    let action
    try {
      action = JSON.parse(text ?? '')
    } catch {
      res.statusCode = 400
      res.end()
      return
    }
    const provider = typeof action?.provider === 'string' ? action.provider : ''
    const runtime = runtimes.get(provider)
    if (runtime === undefined) {
      res.statusCode = 400
      res.end()
      return
    }
    try {
      const send = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify(body))
      }
      if (action?.action === 'begin') {
        // A new attempt replaces every older one for this variant: the old
        // authorization page may still be open, and its late poll must not
        // overwrite the credential this new sign-in is about to produce.
        for (const oldState of runtime.attempts.keys()) login.forget(oldState)
        runtime.attempts.clear()
        runtime.loginGeneration = (runtime.loginGeneration ?? 0) + 1
        const attempt = await login.begin(runtime.variant.region)
        const host = (() => { try { return new URL(attempt.authUrl).host } catch { return '' } })()
        runtime.attempts.set(attempt.state, {
          expectedHash: typeof action.expectedHash === 'string' ? action.expectedHash : undefined,
          generation: runtime.loginGeneration,
          startedEpoch: runtime.accountEpoch,
          startedAtMs: Date.now(),
          polls: 0,
          region: runtime.variant.region,
          host,
        })
        send(200, { status: 'pending', authUrl: attempt.authUrl, state: attempt.state })
        return
      }
      if (action?.action === 'poll') {
        const state = typeof action.state === 'string' ? action.state : ''
        const attempt = runtime.attempts.get(state)
        if (attempt === undefined) {
          send(200, { status: 'pending' })
          return
        }
        // A finished attempt keeps its outcome for a short replay window: the
        // browser poll is a plain interval and a lost response must be able to
        // ask again without exchanging the one-time token a second time. Only
        // a terminal outcome (complete / superseded) is cached: "pending" means
        // the human has not finished yet and every later poll must ask again.
        if (attempt.result !== undefined && attempt.result.status !== 'pending') {
          send(200, { ...attempt.result, diagnostic: loginDiagnostic(attempt) })
          return
        }
        // One token exchange per attempt: concurrent polls share the in-flight
        // promise instead of each spending the same state at the endpoint.
        attempt.inflight ??= (async () => {
          attempt.polls = (attempt.polls ?? 0) + 1
          const outcome = await login.poll({ state, authUrl: '', region: runtime.variant.region })
          attempt.lastDiagnostic = outcome.diagnostic
          if (outcome.status !== 'complete') return { status: 'pending' }
          // Between the poll starting and the token arriving the user may
          // have started another login, cancelled this one, switched
          // accounts or signed out. Applying this outcome then would undo
          // that choice, so it is dropped instead.
          const current = runtime.attempts.get(state) === attempt
            && attempt.generation === runtime.loginGeneration
            && attempt.startedEpoch === runtime.accountEpoch
          if (!current) {
            login.forget(state)
            return { status: 'superseded' }
          }
          login.forget(state)
          const { tokens, account } = outcome
          if (attempt.expectedHash && uidHashOf(account.uid) !== attempt.expectedHash) {
            return { status: 'error', error: 'account_mismatch' }
          }
          const region = tokens.domain === '' ? runtime.variant.region : (tokens.domain.endsWith('workbuddy.ai') ? 'global' : 'cn')
          const credential = {
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            expiresAtMs: Date.now() + (tokens.expiresInSec > 0 ? tokens.expiresInSec * 1000 : 0),
            domain: tokens.domain,
            region,
            uid: account.uid,
            ...account.enterpriseId === undefined ? {} : { enterpriseId: account.enterpriseId },
            ...account.nickname === undefined ? {} : { nickname: account.nickname },
            source: 'login',
          }
          await runtime.store.save(credential)
          runtime.store.traceSession(credential, 'browser-login')
          await runtime.changeAccount(true)
          return { status: 'complete' }
        })()
        let outcome
        try {
          outcome = await attempt.inflight
        } catch (error) {
          attempt.inflight = undefined
          throw error
        }
        attempt.inflight = undefined
        if (outcome.status !== 'pending') attempt.result = outcome
        send(200, { ...outcome, diagnostic: loginDiagnostic(attempt) })
        return
      }
      if (action?.action === 'cancel') {
        const state = typeof action.state === 'string' ? action.state : ''
        login.forget(state)
        runtime.attempts.delete(state)
        runtime.loginGeneration = (runtime.loginGeneration ?? 0) + 1
        res.statusCode = 204
        res.end()
        return
      }
      res.statusCode = 400
      res.end()
    } catch (error) {
      const attempt = action?.state ? runtime.attempts.get(action.state) : undefined
      if (attempt !== undefined) {
        runtime.logger?.warn?.('dsh-workbuddy-connect: login failed', loginDiagnostic(attempt))
      }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({
        status: 'error',
        error: safeMessage(error),
        ...attempt === undefined ? {} : { diagnostic: loginDiagnostic(attempt) },
      }))
    }
  }

  const modelsHandler = async (req, res) => {
    if (req.method !== 'POST' || !routeGuard(req, modelsKey)) {
      res.statusCode = req.method === 'POST' ? 403 : 405
      res.end()
      return
    }
    const text = await readRouteBody(req)
    let action
    try {
      action = JSON.parse(text ?? '')
    } catch {
      res.statusCode = 400
      res.end()
      return
    }
    const provider = typeof action?.provider === 'string' ? action.provider : ''
    const runtime = runtimes.get(provider)
    if (runtime === undefined) {
      res.statusCode = 400
      res.end()
      return
    }
    if (action?.action === 'set-model' && typeof action.model === 'string' && typeof action.enabled === 'boolean') {
      // One model, one new state. The card never sends a list derived from a
      // snapshot of the page: a snapshot is stale the moment the catalog
      // refreshes, and a complement computed from a stale one can disable
      // every model but the one that was clicked.
      const known = new Set(runtime.catalog.all().map(model => model.id))
      if (!known.has(action.model)) {
        res.statusCode = 400
        res.end()
        return
      }
      const next = new Set(runtime.catalog.disabledModels())
      if (action.enabled) next.delete(action.model)
      else next.add(action.model)
      const list = [...next]
      runtime.catalog.setDisabledModels(list)
      runtime.settings.disabledModels = list
      runtime.saveSettings()
      refresh()
      res.statusCode = 204
      res.end()
      return
    }
    if (action?.action === 'set-all' && typeof action.enabled === 'boolean') {
      const list = action.enabled ? [] : runtime.catalog.all().map(model => model.id)
      runtime.catalog.setDisabledModels(list)
      runtime.settings.disabledModels = list
      runtime.saveSettings()
      refresh()
      res.statusCode = 204
      res.end()
      return
    }
    if (action?.action === 'set-disabled' && Array.isArray(action.models)) {
      // Kept for compatibility with an older card. The list is the set of
      // models to KEEP, and the server turns it into the disabled set — the
      // card never gets to name a list of things to remove.
      const known = new Set(runtime.catalog.all().map(model => model.id))
      const keep = new Set(action.models.filter(id => typeof id === 'string' && known.has(id)))
      const next = [...known].filter(id => !keep.has(id))
      runtime.catalog.setDisabledModels(next)
      runtime.settings.disabledModels = next
      runtime.saveSettings()
      refresh()
      res.statusCode = 204
      res.end()
      return
    }
    if (action?.action === 'set-max-window' && typeof action.enabled === 'boolean') {
      runtime.catalog.setUseMaximumContextWindow(action.enabled)
      runtime.settings.useMaximumContextWindow = action.enabled
      runtime.saveSettings()
      refresh()
      res.statusCode = 204
      res.end()
      return
    }
    if (action?.action === 'refresh') {
      await Promise.all([runtime.refreshCatalog(), runtime.refreshCredits()])
      res.statusCode = 204
      res.end()
      return
    }
    res.statusCode = 400
    res.end()
  }

  /**
   * The account switcher's write path.
   *
   * Every action re-reads the disk and then refreshes what the switch changed —
   * catalog and credits belong to the account, so serving the previous account's
   * roster after a switch would be a lie the card cannot detect.
   */
  const accountsHandler = async (req, res) => {
    if (req.method !== 'POST' || !routeGuard(req, accountsKey)) {
      res.statusCode = req.method === 'POST' ? 403 : 405
      res.end()
      return
    }
    const text = await readRouteBody(req)
    let action
    try {
      action = JSON.parse(text ?? '')
    } catch {
      res.statusCode = 400
      res.end()
      return
    }
    const provider = typeof action?.provider === 'string' ? action.provider : ''
    const runtime = runtimes.get(provider)
    if (runtime === undefined) {
      res.statusCode = 400
      res.end()
      return
    }
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    try {
      if (action?.action === 'activate') {
        const handle = typeof action.hash === 'string' ? action.hash : ''
        await runtime.store.accounts.activate(handle)
        await runtime.changeAccount(true)
        reply(200, { ok: true })
        return
      }
      if (action?.action === 'remove') {
        const handle = typeof action.hash === 'string' ? action.hash : ''
        await runtime.store.accounts.remove(handle)
        // `remove` promotes another account when it took the active slot; if none
        // is left the variant really is signed out.
        if (await runtime.store.accounts.active() === undefined) {
          // The account list is empty: also drop the downgrade copy, or the next
          // read migrates the just-deleted account straight back. logout()
          // clears both; it is idempotent, so it is safe after remove().
          await runtime.store.logout()
          await runtime.changeAccount(false)
        } else {
          await runtime.changeAccount(true)
        }
        reply(200, { ok: true })
        return
      }
      if (action?.action === 'clear') {
        await runtime.store.logout()
        await runtime.changeAccount(false)
        reply(200, { ok: true })
        return
      }
      if (action?.action === 'adopt-desktop') {
        // Import one of the sessions the desktop app already holds.
        const wanted = typeof action.uid === 'string' ? action.uid : ''
        const found = await readDesktopCredentials()
        const candidates = found.filter(credential => realmOf(credential) === runtime.variant.region)
        if (candidates.length === 0) {
          reply(200, { ok: false, error: 'no desktop session found for this edition' })
          return
        }
        const chosen = wanted === ''
          ? candidates[0]
          : candidates.find(credential => credential.uid === wanted)
        if (chosen === undefined) {
          reply(200, { ok: false, error: 'that desktop account is no longer stored' })
          return
        }
        // Renew once before storing so the plugin owns its own refresh chain:
        // the desktop app and the plugin must never present the same one-time
        // refresh token. A refused desktop sign-in is reported, not stored.
        await runtime.store.adopt({ ...chosen, region: runtime.variant.region })
        await runtime.changeAccount(true)
        reply(200, { ok: true })
        return
      }
      res.statusCode = 400
      res.end()
    } catch (error) {
      // 200 with `ok: false`: the card shows the reason, and a transport-level
      // error status would surface as a generic failure with no explanation.
      reply(200, { ok: false, error: safeMessage(error) })
    }
  }

  /**
   * Check-in settings and the manual "check in now" button.
   *
   * A separate route from accounts: enabling a daily claim, picking its moment
   * and triggering one are different operations from adding or removing an
   * account, even though both deal with the same credentials.
   */
  const checkInHandler = async (req, res) => {
    if (req.method !== 'POST' || !routeGuard(req, checkInKey)) {
      res.statusCode = req.method === 'POST' ? 403 : 405
      res.end()
      return
    }
    const text = await readRouteBody(req)
    let action
    try {
      action = JSON.parse(text ?? '')
    } catch {
      res.statusCode = 400
      res.end()
      return
    }
    const runtime = runtimes.get(typeof action?.provider === 'string' ? action.provider : '')
    if (runtime === undefined) {
      res.statusCode = 400
      res.end()
      return
    }
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    try {
      if (action?.action === 'set') {
        if (typeof action.enabled === 'boolean') runtime.checkInEnabled = action.enabled
        if (typeof action.minuteOfDay === 'number') runtime.checkInMinute = normalizeCheckinMinute(action.minuteOfDay)
        runtime.saveSettings()
        // Re-arm so a changed moment takes effect without a restart.
        runtime.checkInScheduler.rearm()
        reply(200, { ok: true })
        return
      }
      if (action?.action === 'now') {
        const outcomes = await runtime.checkInScheduler.checkInNow(runtime.variant.id)
        reply(200, { ok: true, outcomes })
        return
      }
      if (action?.action === 'clear-logs') {
        runtime.checkInStore.clearLogs(runtime.variant.id)
        reply(200, { ok: true })
        return
      }
      res.statusCode = 400
      res.end()
    } catch (error) {
      reply(200, { ok: false, error: safeMessage(error) })
    }
  }

  /**
   * Plugin-wide UI preferences (shared by both editions).
   *
   * Only the sidebar visibility lives here; model toggles and check-in stay in
   * each edition's own settings file because they are per-account concerns.
   */
  const preferencesHandler = async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    // Bootstrap the sidebar without reading accounts or the model catalog.
    if (req.method === 'GET' && localRequest(req)) {
      return reply(200, { preferences: readPreferences(dataDir), preferencesKey })
    }
    if (req.method !== 'POST' || !routeGuard(req, preferencesKey)) {
      res.statusCode = req.method === 'GET' || req.method === 'POST' ? 403 : 405
      res.end()
      return
    }
    let action
    try {
      action = JSON.parse(await readRouteBody(req) ?? '')
    } catch {
      res.statusCode = 400
      res.end()
      return
    }
    try {
      if (action?.action === 'set' && typeof action.showSidebarPanel === 'boolean') {
        const next = writePreferences(dataDir, { showSidebarPanel: action.showSidebarPanel })
        reply(200, { ok: true, preferences: next })
        return
      }
      res.statusCode = 400
      res.end()
    } catch (error) {
      reply(200, { ok: false, error: safeMessage(error) })
    }
  }

  const authHandler = async (req, res) => {
    if (req.method !== 'POST' || !routeGuard(req, authKey)) {
      res.statusCode = req.method === 'POST' ? 403 : 405
      res.end()
      return
    }
    const text = await readRouteBody(req)
    let action
    try {
      action = JSON.parse(text ?? '')
    } catch {
      res.statusCode = 400
      res.end()
      return
    }
    const provider = typeof action?.provider === 'string' ? action.provider : ''
    const runtime = runtimes.get(provider)
    if (runtime === undefined) {
      res.statusCode = 400
      res.end()
      return
    }
    if (action?.action === 'logout') {
      await runtime.store.logout()
      await runtime.changeAccount(false)
      res.statusCode = 204
      res.end()
      return
    }
    if (action?.action === 'import-desktop') {
      // Adopt the session the WorkBuddy desktop app is already signed in to.
      // A convenience, not a dependency: the plugin's own device-authorization
      // login stays the primary path and works without the app installed.
      try {
        const credential = await readDesktopCredential()
        if (credential === undefined) {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ ok: false, error: 'no desktop session found' }))
          return
        }
        const region = regionOf(credential.domain)
        if (region !== runtime.variant.region) {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({
            ok: false,
            error: `the desktop app is signed in to ${region === 'global' ? 'WorkBuddy AI' : 'WorkBuddy (CN)'}, not ${runtime.variant.appName}`,
          }))
          return
        }
        // Renew once before storing so the plugin owns its own refresh chain:
        // the desktop app and the plugin must never present the same one-time
        // refresh token. A refused desktop sign-in is reported, not stored.
        await runtime.store.adopt({ ...credential, region })
        await runtime.changeAccount(true)
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: true }))
        return
      } catch (error) {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: false, error: safeMessage(error) }))
        return
      }
    }
    res.statusCode = 400
    res.end()
  }
  //#endregion

  // Card routes on the host web server (same-origin for the browser half).
  // Deferred injection: a headless host without the webServer service simply
  // never runs this callback, and the model channel keeps working.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const a = webCtx.webServer.register({ kind: 'exact', path: `${ROUTE_BASE}/status`, handler: statusHandler })
      const b = webCtx.webServer.register({ kind: 'exact', path: `${ROUTE_BASE}/login`, handler: loginHandler })
      const c = webCtx.webServer.register({ kind: 'exact', path: `${ROUTE_BASE}/models`, handler: modelsHandler })
      const d = webCtx.webServer.register({ kind: 'exact', path: `${ROUTE_BASE}/auth`, handler: authHandler })
      const e = webCtx.webServer.register({ kind: 'exact', path: `${ROUTE_BASE}/accounts`, handler: accountsHandler })
      const f = webCtx.webServer.register({ kind: 'exact', path: `${ROUTE_BASE}/checkin`, handler: checkInHandler })
      const g = webCtx.webServer.register({ kind: 'exact', path: `${ROUTE_BASE}/preferences`, handler: preferencesHandler })
      return () => {
        a()
        b()
        c()
        d()
        e()
        f()
        g()
      }
    }, 'dsh-workbuddy-connect: web routes')
  })

  // Start after all runtimes are constructed: the scheduler's startup catch-up
  // reads each variant's enabled flag, which the settings only expose now.
  for (const runtime of runtimes.values()) runtime.checkInScheduler.start()

  ctx.effect(() => async () => {
    for (const runtime of runtimes.values()) {
      runtime.accountEpoch++
      runtime.checkInScheduler.dispose()
    }
    for (const shim of shims.values()) {
      try {
        await shim.close()
      } catch {
        // A shim that fails to close cleanly must not block the teardown.
      }
    }
  })
}

export default { name, inject, apply }

// Internal surfaces exported for tests and CLI use.
export {
  VariantRuntime,
  WORKBUDDY_VARIANTS,
  controlKeys,
  fallbackFor,
  prepareChatBody,
  prepareInternationalChatBody,
  realmOf,
  safeMessage,
  variantFor,
}
