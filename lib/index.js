/**
 * dsh-workbuddy-connect — host half.
 *
 * Registers a `workbuddy` and a `workbuddy-ai` LLM provider whose models are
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
 * by the settings card, refreshed on demand. Nothing is read out of the
 * desktop app's own state, so the plugin works whether or not that app is
 * installed.
 *
 * @module dsh-workbuddy-connect
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WorkBuddyCredentialStore, WorkBuddyLoginClient, readJsonFile, writeJsonAtomic } from './auth.js'
import { WorkBuddyCatalog, fallbackFor } from './catalog.js'
import { createWorkBuddyAdapter } from './adapter.js'
import { createWorkBuddyShim } from './shim.js'
import { CheckInScheduler, createCheckInStore, DEFAULT_CHECKIN_MINUTE, isPastCheckinTime, normalizeCheckinMinute } from './checkin.js'
import { normalizeConcurrency, createConcurrencyLimiter } from './limiter.js'
import { createAccountPool, normalizePoolSettings, DEFAULT_POOL_SETTINGS } from './pool.js'
import { WorkBuddyUpstreamClient, modelWithCurrentPromotion, prepareChatBody, prepareInternationalChatBody, rateIsPaid, realmOf, regionOf } from './upstream.js'
import { readDesktopCredential, readDesktopCredentials, findDesktopExecutable } from './atrest.js'
import { discoverProfileDir, workbuddyPluginDataDir, workbuddyStateDir } from './paths.js'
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

/** How often the credit balance is refreshed for the card. */
const CREDITS_REFRESH_MS = 5 * 60_000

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
    update: randomBytes(24).toString('hex'),
    accounts: randomBytes(24).toString('hex'),
    checkIn: randomBytes(24).toString('hex'),
    runtime: randomBytes(24).toString('hex'),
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
function routeGuard(req, key) {
  const host = req.headers.host
  if (typeof host !== 'string' || !/^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(host)) return false
  const origin = req.headers.origin
  if (origin !== undefined && !/^https?:\/\/(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(String(origin))) return false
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
    .slice(0, 500)
}

/**
 * The body of a card action, minus the two fields that address the route itself.
 *
 * A patch over stored settings must not be able to smuggle `action` or
 * `provider` into `normalizePoolSettings` — they would be ignored there today,
 * but "the normalizer drops unknown keys" is a property to rely on deliberately
 * rather than by accident.
 */
function stripProvider(action) {
  const { action: _ignoredAction, provider: _ignoredProvider, ...rest } = action ?? {}
  return rest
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
    this.variant = variant
    this.logger = options.logger
    this.dataDir = options.dataDir
    this.stateDir = options.stateDir
    this.client = options.client
    this.login = options.login
    this.onChange = options.onChange
    /** Pending login attempts, keyed by the upstream's state string. */
    this.attempts = new Map()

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
    /**
     * How many upstream chats may run at once, and whether saved accounts are
     * rotated.
     *
     * Both default to "exactly what the plugin did before this existed": no gate
     * and no rotation. An upgrade therefore changes nothing until somebody asks
     * for it, which matters because a gate that appears on upgrade would make
     * existing sessions look broken, and a pool that appears on upgrade would
     * start spending somebody else's credits without being asked.
     */
    this.concurrency = normalizeConcurrency(this.settings.concurrency)
    this.poolSettings = normalizePoolSettings(this.settings.pool)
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
    this.accountRestricted = reason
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
      // Bumped to 2 when `concurrency` and `pool` were added. The reader takes
      // every field by name and falls back per field, so a version-1 file left
      // by an older install is read without complaint and a version-2 file
      // drops back to the old behaviour when an older build reads it.
      version: 2,
      disabledModels: this.catalog.disabledModels(),
      useMaximumContextWindow: this.catalog.useMaximumContextWindow === true,
      checkInEnabled: this.checkInEnabled === true,
      checkInMinute: this.checkInMinute,
      concurrency: {
        global: this.concurrency.global,
        perAccount: this.concurrency.perAccount,
      },
      pool: {
        enabled: this.poolSettings.enabled,
        strategy: this.poolSettings.strategy,
        maxAttempts: this.poolSettings.maxAttempts,
        cooldownMinutes: this.poolSettings.cooldownMinutes,
        creditCooldownMinutes: this.poolSettings.creditCooldownMinutes,
        // Only the exclusion list is a user instruction worth persisting.
        // Cooldowns are transient upstream conditions and stay in memory, so
        // reopening the plugin does not resurrect a stale five-minute park.
        excluded: this.poolSettings.excluded,
      },
    })
  }

  /**
   * Push the current settings into the live gate and pool.
   *
   * Called after any change, from either the file or the card. Both objects are
   * rebuilt-in-place rather than reconstructed, because the shim holds them and
   * a new instance would only take effect after a restart.
   */
  applyRuntimeSettings() {
    this.limiter?.setLimit(this.concurrency.global)
    this.pool?.setPerAccountLimit(this.concurrency.perAccount)
    this.pool?.configure(this.poolSettings)
  }

  /**
   * Seed the catalog from the account's last successful live list, so a
   * restart serves the same roster the account actually had.
   */
  seedFromSavedCatalog() {
    const saved = readJsonFile(this.catalogPath())
    if (!Array.isArray(saved?.models) || saved.models.length === 0) return
    this.catalog.set(saved.models, 'saved', saved.fetchedAtMs)
  }

  /**
   * Refresh the model catalog from the upstream.
   *
   * The three-level degradation is explicit: a successful fetch becomes
   * `live`, a failure leaves whatever was in force (saved or fallback) and
   * records the reason, so the card can say which one the user is looking at.
   */
  async refreshCatalog() {
    try {
      const credential = await this.store.resolve()
      const models = await this.client.fetchModels(credential)
      // The rows are stored RAW: a promotion is re-derived on every read
      // (it is time-boxed, so a cached "Free now" must stop claiming itself
      // when the window closes). Applying it here as well would layer the
      // badge on twice — once by the fetch and once by every read.
      this.catalog.set(models, 'live', Date.now())
      this.catalog.lastError = undefined
      writeJsonAtomic(this.catalogPath(), {
        version: 1,
        fetchedAtMs: this.catalog.fetchedAtMs,
        models,
      })
      this.onChange?.()
      return true
    } catch (error) {
      this.catalog.lastError = safeMessage(error)
      this.logger?.warn?.(`dsh-workbuddy-connect: ${this.variant.displayName} catalog refresh failed`, error)
      return false
    }
  }

  /** Refresh the credit balance for the card. */
  async refreshCredits() {
    try {
      const credential = await this.store.resolve()
      this.credits = await this.client.fetchCredits(credential)
      this.creditsError = undefined
    } catch (error) {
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
    // The account list is a summary (no tokens, no full uid — see
    // WorkBuddyAccountStore#list) plus the count, which is what the card needs to
    // decide whether a switcher is worth showing at all.
    let accounts = []
    try {
      accounts = (await this.store.accounts.list()).map(account => ({
        uidShort: account.uidShort,
        hash: account.hash,
        ...account.nickname === undefined ? {} : { nickname: account.nickname },
        expired: account.expired,
        active: account.active,
      }))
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
      auth: { ...auth, sessionStale: this.sessionStale, accountRestricted: this.accountRestricted },
      accounts,
      checkIn: {
        enabled: this.checkInEnabled === true,
        minuteOfDay: this.checkInMinute,
        pastTime: isPastCheckinTime(this.checkInMinute),
        nextRunAtMs: this.checkInScheduler?.nextRunAt(this.variant.id) ?? null,
        record: this.checkInStore?.read(this.variant.id) ?? null,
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
      runtime: {
        concurrency: {
          global: this.concurrency.global,
          perAccount: this.concurrency.perAccount,
          // Live occupancy, so the card can say "2 in flight, 1 queued" instead
          // of only showing the ceiling it was told about.
          active: this.limiter?.stats().active ?? 0,
          queued: this.limiter?.stats().queued ?? 0,
        },
        pool: {
          enabled: this.poolSettings.enabled,
          strategy: this.poolSettings.strategy,
          maxAttempts: this.poolSettings.maxAttempts,
          cooldownMinutes: this.poolSettings.cooldownMinutes,
          creditCooldownMinutes: this.poolSettings.creditCooldownMinutes,
          // The per-account rows carry counters and a deadline, never a token:
          // the store's own `list()` already keeps credentials out, and this
          // adds only the pool's opinion of each account.
          accounts: await this.#poolSnapshot(),
        },
      },
    }
  }

  /** The pool's per-account view, degrading to the plain list if it cannot answer. */
  async #poolSnapshot() {
    if (this.pool === undefined) return []
    try {
      return await this.pool.snapshot()
    } catch {
      // A snapshot is a diagnostic: its failure must not take the card down.
      return []
    }
  }

  /** Forget pool state for accounts that no longer exist. */
  async prunePool() {
    if (this.pool === undefined) return
    try {
      const list = await this.store.accounts.list()
      this.pool.prune(new Set(list.map(account => account.hash)))
      // An exclusion for an account that no longer exists is dead weight in the
      // settings file, and would silently suppress a re-added account.
      const live = new Set(list.map(account => account.hash))
      const kept = this.poolSettings.excluded.filter(hash => live.has(hash))
      if (kept.length !== this.poolSettings.excluded.length) {
        this.poolSettings = normalizePoolSettings({ ...this.poolSettings, excluded: kept })
        this.saveSettings()
        this.applyRuntimeSettings()
      }
    } catch {
      // Pruning is housekeeping; it must never fail a removal the user asked for.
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
  // The profile whose lockfile records this installed copy. Discovered once at
  // startup: it is the manifest-and-link resolution `paths.js` already performs
  // for the data directory, and it cannot change while this process runs.
  const profileDir = discoverProfileDir()
  const client = new WorkBuddyUpstreamClient()
  const login = new WorkBuddyLoginClient()
  const { login: loginKey, models: modelsKey, auth: authKey, update: updateKey, accounts: accountsKey, checkIn: checkInKey, runtime: runtimeKey } = controlKeys()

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
          return client.checkIn(credential)
        },
      }],
    })
    runtime.seedFromSavedCatalog()
    /**
     * The two runtime controls, built per variant.
     *
     * Per variant rather than shared, for the same reason everything else is:
     * the two products have separate account directories, separate gateways and
     * separate quotas, so a single gate would make one edition's burst throttle
     * the other, and a single pool would rotate a CN token onto the
     * international gateway.
     */
    runtime.limiter = createConcurrencyLimiter(runtime.concurrency.global)
    runtime.pool = createAccountPool({
      accounts: runtime.store.accounts,
      // `resolveFor` refreshes on demand and writes with `activate: false`, so a
      // rotated account's renewed token never moves the user's active pointer.
      resolveCredential: handle => runtime.store.resolveFor(handle),
      logger: ctx.logger,
    })
    runtime.applyRuntimeSettings()
    // A variant with no credential shows no models at all: offering the
    // compiled-in roster to a signed-out user would advertise models that can
    // only fail.
    const auth = await runtime.store.status()
    runtime.catalog.setVisible(auth.state === 'signed-in')
    runtimes.set(variant.id, runtime)

    // The shim speaks to the upstream; the adapter speaks to the shim.
    const shim = createWorkBuddyShim({
      store: runtime.store,
      client,
      catalog: runtime.catalog,
      logger: ctx.logger,
      // Wire in the gate and the pool. Absent, the shim behaves exactly as it
      // did before either existed — which is also what a disabled gate and a
      // disabled pool configure themselves into.
      limiter: runtime.limiter,
      pool: runtime.pool,
      prepareBody: (raw, options) => (variant.region === 'global'
        ? prepareInternationalChatBody(raw, options)
        : prepareChatBody(raw, options)),
      defaultEffortFor: id => runtime.catalog.current().find(entry => entry.id === id)?.reasoning?.defaultEffort,
      // The upstream refusing the stored credential is the only trustworthy
      // signal that the session was rotated away; the card turns it into a
      // visible hint instead of a stale "signed in" badge.
      onSessionDead: () => runtime.markSessionStale(),
      // A restriction is a different failure with a different fix, so it gets
      // its own mark rather than sharing the stale-session one.
      onAccountRestricted: reason => runtime.markAccountRestricted(reason),
      onSessionFresh: () => {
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
  }

  // Register synchronously, before any await: the headless host starts its
  // first turn the moment the fiber is ready and does not await an async setup
  // continuation, so an adapter registered after an `await` loses the race.
  for (const [id, built] of adapters) {
    try {
      const releaseAdapter = ctx.llm.registerAdapter([id], built.adapter)
      disposers.push(releaseAdapter)
    } catch (error) {
      ctx.logger?.error?.(`dsh-workbuddy-connect: registerAdapter failed for ${id}`, error)
    }
  }
  try {
    const releaseDirectory = ctx.llm.registerConfigurableProviders(WORKBUDDY_VARIANTS.map(variant => ({
      provider: variant.id,
      displayName: variant.displayName,
      settingsNs: ctx.fiber?.entry?.options?.id ?? variant.id,
      settingsPath: [],
      declared: false,
    })))
    disposers.push(releaseDirectory)
  } catch (error) {
    ctx.logger?.error?.('dsh-workbuddy-connect: registerConfigurableProviders failed', error)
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
    void runtime.refreshCatalog().then(() => refresh())
    void runtime.refreshCredits()
  }
  // When the listen event lands (including the ephemeral-port fallback), the
  // descriptors' embedded baseUrl may have changed — re-snapshot them.
  for (const shim of shims.values()) {
    void shim.ready.then(up => {
      if (up) refresh()
    })
  }

  ctx.effect(() => {
    const timer = setInterval(() => {
      for (const runtime of runtimes.values()) {
        void runtime.refreshCatalog().then(() => refresh())
        void runtime.refreshCredits()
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
    const host = req.headers.host
    if (typeof host !== 'string' || !/^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(host)) {
      res.statusCode = 403
      res.end()
      return
    }
    const origin = req.headers.origin
    if (origin !== undefined && !/^https?:\/\/(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(String(origin))) {
      res.statusCode = 403
      res.end()
      return
    }
    void (async () => {
      const variants = {}
      for (const [id, runtime] of runtimes) variants[id] = await runtime.status()
      const payload = JSON.stringify({
        status: 'ok',
        version: PLUGIN_VERSION,
        variants,
        loginKey,
        modelsKey,
        authKey,
        // The update route reads only, but it is still guarded like every
        // other card route: the key travels with the status document the card
        // already fetches, which is how `loginKey`/`modelsKey` reach it too.
        updateKey,
        accountsKey,
        checkInKey,
        runtimeKey,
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
      if (action?.action === 'begin') {
        const attempt = await login.begin(runtime.variant.region)
        runtime.attempts.set(attempt.state, { startedAtMs: Date.now() })
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ status: 'pending', authUrl: attempt.authUrl, state: attempt.state }))
        return
      }
      if (action?.action === 'poll') {
        const state = typeof action.state === 'string' ? action.state : ''
        const attempt = runtime.attempts.get(state)
        if (attempt === undefined) {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ status: 'pending' }))
          return
        }
        const outcome = await login.poll({ state, authUrl: '', region: runtime.variant.region })
        if (outcome.status !== 'complete') {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ status: 'pending' }))
          return
        }
        login.forget(state)
        runtime.attempts.delete(state)
        const { tokens, account } = outcome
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
        // A fresh sign-in is a new credential. The stale mark described the
        // OLD one, so it must not survive the replacement — otherwise the card
        // keeps advising a re-import the user just performed, and only a
        // successful generation clears it. (An account restriction is
        // deliberately kept: it belongs to the account, not the credential.)
        runtime.markSessionFresh()
        runtime.catalog.setVisible(true)
        await runtime.refreshCatalog()
        await runtime.refreshCredits()
        refresh()
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ status: 'complete' }))
        return
      }
      if (action?.action === 'cancel') {
        const state = typeof action.state === 'string' ? action.state : ''
        login.forget(state)
        runtime.attempts.delete(state)
        res.statusCode = 204
        res.end()
        return
      }
      res.statusCode = 400
      res.end()
    } catch (error) {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ status: 'error', error: safeMessage(error) }))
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
      await runtime.refreshCatalog()
      await runtime.refreshCredits()
      refresh()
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
        // A switch replaces the credential, so the stale mark describes the old
        // account and must not survive it. An account restriction is kept: it
        // belongs to the account, and the new one is only cleared by its own
        // successful call.
        runtime.markSessionFresh()
        runtime.catalog.setVisible(true)
        runtime.credits = undefined
        runtime.creditsError = undefined
        // The newly active account may itself be parked from an earlier
        // refusal; clearing that is what makes a manual switch feel like a fix
        // rather than a different error.
        runtime.pool?.reportSuccess(handle)
        await runtime.refreshCatalog()
        await runtime.refreshCredits()
        refresh()
        reply(200, { ok: true })
        return
      }
      if (action?.action === 'remove') {
        const handle = typeof action.hash === 'string' ? action.hash : ''
        await runtime.store.accounts.remove(handle)
        // Drop the removed account's pool state, or a later account hashing the
        // same would inherit its cooldown and its cursor position.
        await runtime.prunePool()
        // `remove` promotes another account when it took the active slot; if none
        // is left the variant really is signed out.
        if (await runtime.store.accounts.active() === undefined) {
          // The account list is empty: also drop the downgrade copy, or the next
          // read migrates the just-deleted account straight back. logout()
          // clears both; it is idempotent, so it is safe after remove().
          await runtime.store.logout()
          runtime.catalog.setVisible(false)
          runtime.credits = undefined
        } else {
          await runtime.refreshCatalog()
          await runtime.refreshCredits()
        }
        refresh()
        reply(200, { ok: true })
        return
      }
      if (action?.action === 'clear') {
        await runtime.store.logout()
        await runtime.prunePool()
        runtime.catalog.setVisible(false)
        runtime.credits = undefined
        runtime.creditsError = undefined
        runtime.markSessionFresh()
        refresh()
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
        await runtime.store.save({ ...chosen, region: runtime.variant.region })
        runtime.markSessionFresh()
        runtime.catalog.setVisible(true)
        await runtime.refreshCatalog()
        await runtime.refreshCredits()
        refresh()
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
      runtime.catalog.setVisible(false)
      runtime.credits = undefined
      refresh()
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
        await runtime.store.save({ ...credential, region })
        // The import replaced the credential, so the stale mark no longer
        // describes what is stored. Without this the card keeps showing "the
        // desktop app rotated its session" immediately after the user did
        // exactly what that message asked for. (The account-restriction mark
        // stays: re-importing cannot lift a restriction.)
        runtime.markSessionFresh()
        runtime.catalog.setVisible(true)
        await runtime.refreshCatalog()
        await runtime.refreshCredits()
        refresh()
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

  /**
   * Concurrency and account-pool settings, plus the pool's live controls.
   *
   * One route rather than two because these settings are read together and
   * changed together: the per-account ceiling is a concurrency number that only
   * the pool can enforce, and every write below ends with the same
   * `saveSettings()` + `applyRuntimeSettings()` pair. Splitting them would mean
   * two routes that must stay in step about which file they write.
   *
   * Validation is total and per-field: an out-of-range number is clamped rather
   * than rejected (the card cannot produce one, a hand-edited file can), while
   * an *unknown* action or a wrong-typed required field is a 400 — silently
   * ignoring those turns a broken card into a mystery.
   */
  const runtimeHandler = async (req, res) => {
    if (req.method !== 'POST' || !routeGuard(req, runtimeKey)) {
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
      if (action?.action === 'set-concurrency') {
        // Absent keys keep their stored value, so the card can send one number.
        const next = normalizeConcurrency({
          global: action.global === undefined ? runtime.concurrency.global : action.global,
          perAccount: action.perAccount === undefined ? runtime.concurrency.perAccount : action.perAccount,
        })
        runtime.concurrency = next
        runtime.saveSettings()
        runtime.applyRuntimeSettings()
        reply(200, { ok: true, concurrency: next })
        return
      }
      if (action?.action === 'set-pool') {
        // Same shape as above: a partial patch over the stored settings.
        runtime.poolSettings = normalizePoolSettings({ ...runtime.poolSettings, ...stripProvider(action) })
        runtime.saveSettings()
        runtime.applyRuntimeSettings()
        reply(200, { ok: true, pool: runtime.poolSettings })
        return
      }
      if (action?.action === 'set-pool-exclude') {
        const hash = typeof action.hash === 'string' ? action.hash : ''
        if (!/^[0-9a-f]{16}$/u.test(hash) || typeof action.excluded !== 'boolean') {
          res.statusCode = 400
          res.end()
          return
        }
        const excluded = new Set(runtime.poolSettings.excluded)
        if (action.excluded) excluded.add(hash)
        else excluded.delete(hash)
        runtime.poolSettings = normalizePoolSettings({ ...runtime.poolSettings, excluded: [...excluded] })
        runtime.saveSettings()
        runtime.applyRuntimeSettings()
        reply(200, { ok: true, pool: runtime.poolSettings })
        return
      }
      if (action?.action === 'clear-cooldowns') {
        // Runtime state only: nothing to persist, and the settings file must
        // never learn about a cooldown in the first place.
        runtime.pool?.clearCooldowns()
        reply(200, { ok: true })
        return
      }
      res.statusCode = 400
      res.end()
    } catch (error) {
      reply(200, { ok: false, error: safeMessage(error) })
    }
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
      const g = webCtx.webServer.register({ kind: 'exact', path: `${ROUTE_BASE}/runtime`, handler: runtimeHandler })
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
    for (const runtime of runtimes.values()) runtime.checkInScheduler.dispose()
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
  normalizeConcurrency,
  normalizePoolSettings,
  prepareChatBody,
  prepareInternationalChatBody,
  realmOf,
  safeMessage,
  variantFor,
}
