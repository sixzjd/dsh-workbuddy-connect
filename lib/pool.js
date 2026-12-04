/**
 * A pool of saved accounts, rotated per request.
 *
 * The plugin already stores more than one credential per realm (see
 * `accounts.js`), but until now only the *active* one was ever used: the others
 * existed purely so a human could switch between them by hand. That is the
 * wrong shape for the two failures people actually hit — a gateway that
 * throttles one account while another sits idle, and an account whose credits
 * ran out mid-session — because both are fixed by sending the *next* request
 * somewhere else, not by asking the human to click a dropdown.
 *
 * Design constraints, each of which is a bug this file must not have:
 *
 * - **The pool never writes `active.json`.** The active pointer is the user's
 *   explicit choice and it decides which account the card shows, which account
 *   the quota panel reads, and which account a `/v1/models` fetch uses. Rotating
 *   traffic must be invisible to all three, or "轮询" becomes "silently switches
 *   the account I picked".
 * - **A rotation is not a switch.** `workbuddy` and `workbuddy-global` hold
 *   separate pools and separate pointers; a hash from one realm can never be
 *   admitted to the other's gateway (the store's `credential()` re-checks it).
 * - **Picking must not race.** Slot accounting is incremented *before* the
 *   credential is awaited. Without that, two requests arriving together both
 *   read "everyone is idle", both pick the same least-busy account, and the
 *   per-account ceiling is exceeded on the very first burst.
 * - **Cooldown is memory only.** It describes a transient upstream condition,
 *   so it must not survive a restart and must not be written into the settings
 *   file — the settings file holds what the user asked for, and the card has a
 *   separate button to clear a cooldown early.
 *
 * @module dsh-workbuddy-connect/pool
 */

/** Rotation strategies the settings accept. */
export const POOL_STRATEGIES = ['round-robin', 'least-busy']

/** Defaults chosen so enabling the pool is the only thing a user has to decide. */
export const DEFAULT_POOL_SETTINGS = {
  enabled: false,
  strategy: 'round-robin',
  maxAttempts: 2,
  cooldownMinutes: 5,
  creditCooldownMinutes: 60,
  excluded: [],
}

/** Upper bound on the exponential cooldown growth, as a multiple of the base. */
const MAX_BACKOFF_FACTOR = 4

/** A uid hash as the account store spells it; a hostile settings file cannot escape this. */
const HASH_PATTERN = /^[0-9a-f]{16}$/

/** Clamp one numeric pool setting. */
function clampNumber(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const whole = Math.trunc(value)
  if (whole < min) return min
  if (whole > max) return max
  return whole
}

/**
 * Normalize the pool settings a variant stores.
 *
 * Total by construction: every field falls back rather than throwing, because
 * this runs on card writes, on file reads, and on hand-edited settings alike,
 * and a bad value must degrade to the previous behaviour instead of breaking
 * the provider.
 */
export function normalizePoolSettings(input) {
  const source = typeof input === 'object' && input !== null ? input : {}
  const strategy = POOL_STRATEGIES.includes(source['strategy']) ? source['strategy'] : DEFAULT_POOL_SETTINGS.strategy
  const rawExcluded = Array.isArray(source['excluded']) ? source['excluded'] : []
  return {
    enabled: source['enabled'] === true,
    strategy,
    maxAttempts: clampNumber(source['maxAttempts'], DEFAULT_POOL_SETTINGS.maxAttempts, 1, 4),
    cooldownMinutes: clampNumber(source['cooldownMinutes'], DEFAULT_POOL_SETTINGS.cooldownMinutes, 1, 120),
    creditCooldownMinutes: clampNumber(
      source['creditCooldownMinutes'],
      DEFAULT_POOL_SETTINGS.creditCooldownMinutes,
      5,
      1440,
    ),
    excluded: [...new Set(rawExcluded.filter(hash => typeof hash === 'string' && HASH_PATTERN.test(hash)))],
  }
}

/** One account's runtime state inside the pool. */
class PoolEntry {
  constructor(hash) {
    this.hash = hash
    /** Requests currently holding this account. */
    this.inflight = 0
    /** When a cooldown ends, in epoch ms; `0`/absent means usable. */
    this.cooldownUntilMs = 0
    /** Why it is cooling down, kept so the card can explain it. */
    this.cooldownReason = undefined
    /** Consecutive failures, which lengthen the next cooldown. */
    this.failures = 0
  }
}

/**
 * The rotating account selector for one variant.
 *
 * Constructed once per variant and shared by every request through that
 * variant's shim, so the rotation cursor and the cooldown table are process
 * wide — a per-request pool would restart the rotation on every call and hand
 * every request the first account.
 */
export class AccountPool {
  /**
   * @param {object} options
   * @param {object} options.accounts The realm's `WorkBuddyAccountStore`.
   * @param {(handle: string) => Promise<object|undefined>} options.resolveCredential
   *   Resolve (and refresh) one account's credential WITHOUT claiming the active
   *   slot. Supplied by the credential store so this module needs no HTTP client.
   * @param {() => number} [options.now] Clock, injectable for tests.
   * @param {object} [options.logger] Host logger.
   */
  constructor(options) {
    this.accounts = options.accounts
    this.resolveCredential = options.resolveCredential
    this.now = options.now ?? Date.now
    this.logger = options.logger
    this.settings = normalizePoolSettings(undefined)
    /**
     * Optional per-account ceiling.
     *
     * Owned by the concurrency settings rather than the pool's, because it
     * bounds *concurrency*, not rotation — but enforced here, because this is
     * where an account is actually chosen and therefore the only place that can
     * skip a saturated one. Pushed in by the runtime after both are normalized.
     */
    this.perAccountLimit = 0
    /** Runtime state per account hash; pruned when an account disappears. */
    this.entries = new Map()
    /** Round-robin cursor: the last hash handed out. */
    this.cursor = undefined
  }

  /** Adopt new settings (from the settings file, or the card). */
  configure(settings) {
    this.settings = normalizePoolSettings(settings)
    return this.settings
  }

  /** Set the per-account concurrency ceiling (`0` = none). */
  setPerAccountLimit(limit) {
    this.perAccountLimit = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 0
    return this.perAccountLimit
  }

  /**
   * How many accounts one request may try.
   *
   * Read by the shim per request rather than captured at construction, so a
   * change in the card applies to the next turn instead of the next restart.
   * With the pool switched off this is 1: a single-account request has nowhere
   * to rotate to, and the pool must not silently become a retry policy.
   */
  maxAttempts() {
    return this.settings.enabled ? this.settings.maxAttempts : 1
  }

  /** Create-or-fetch the runtime state for one account. */
  #entry(hash) {
    let entry = this.entries.get(hash)
    if (entry === undefined) {
      entry = new PoolEntry(hash)
      this.entries.set(hash, entry)
    }
    return entry
  }

  /**
   * Whether this account may be handed out right now, and why not when it may not.
   *
   * Note what is NOT checked here: `expired`. A stored access token that has run
   * out is not a dead account — `resolveCredential` refreshes it on demand, and
   * that is exactly how every account worked before the pool existed. Filtering
   * on the stored expiry would turn "renewable" into "unusable", which is the
   * one regression this refactor must not introduce. Only a refresh that
   * actually fails marks the account, through `reportFailure`.
   */
  #blockedReason(account, excludeHashes, poolEnabled) {
    if (excludeHashes.has(account.hash)) return 'tried'
    // `excluded` is a pool instruction ("do not rotate onto this one"). With the
    // pool off there is no rotation to keep the account out of — it is the
    // account the user picked, and refusing it would be a sign-out.
    if (poolEnabled && this.settings.excluded.includes(account.hash)) return 'excluded'
    const entry = this.entries.get(account.hash)
    if (entry !== undefined && entry.cooldownUntilMs > this.now()) return 'cooldown'
    return undefined
  }

  /**
   * Choose an account and hand back its credential.
   *
   * Returns `undefined` when nothing is available: a realm with no accounts at
   * all, a pool whose members are all cooling down, or a request that has
   * already tried everything. The caller turns that into one honest refusal
   * rather than a retry storm.
   */
  async acquire(signal, options = {}) {
    if (signal?.aborted === true) return undefined
    const excludeHashes = options.excludeHashes ?? new Set()
    // `accounts.list()` is re-read per call, so a sign-in or a removal is
    // visible to the very next request without restarting anything. A stale
    // in-memory roster is how a pool ends up aiming traffic at a file that was
    // deleted seconds ago.
    const accounts = await this.accounts.list()
    const poolEnabled = this.settings.enabled
    // With the pool off there is no rotation: the request goes where the user
    // pointed it. The active account is still filtered through the same checks
    // (cooldown, already-tried) so both modes share one code path — a single
    // account that the upstream just throttled must be reported as such in
    // either mode.
    const candidates = poolEnabled
      ? accounts
      : accounts.filter(account => account.active === true)
    // A credential that cannot be resolved is skipped in favour of the next
    // account, not answered with a refusal: one expired refresh token must not
    // take down a pool whose other members are fine.
    const skipped = new Set()
    for (;;) {
      const usable = []
      for (const account of candidates) {
        if (skipped.has(account.hash)) continue
        const reason = this.#blockedReason(account, excludeHashes, poolEnabled)
        if (reason === undefined) usable.push(account)
        else if (reason !== 'tried') this.#entry(account.hash)
      }
      // Per-account ceiling: an account already carrying its share is skipped,
      // but only while another account could take the request. If every usable
      // account is saturated, the global gate is what should be queueing, so
      // admitting anyway beats refusing outright.
      const perAccountLimit = this.perAccountLimit
      const unslotted = perAccountLimit > 0
        ? usable.filter(account => (this.entries.get(account.hash)?.inflight ?? 0) < perAccountLimit)
        : usable
      const pool = unslotted.length > 0 ? unslotted : usable
      if (pool.length === 0) return undefined

      const chosen = this.#pick(pool)
      const entry = this.#entry(chosen.hash)
      // Claimed BEFORE the await: two concurrent acquires must not both read
      // this account as idle and both pick it, or the per-account ceiling is
      // exceeded on the very first burst.
      entry.inflight += 1
      this.cursor = chosen.hash
      let credential
      try {
        credential = await this.resolveCredential(chosen.hash)
      } catch (error) {
        entry.inflight = Math.max(0, entry.inflight - 1)
        this.reportFailure(chosen.hash, 'session_dead')
        this.logger?.warn?.(`dsh-workbuddy-connect: account ${chosen.uidShort} could not be resolved`, error)
        skipped.add(chosen.hash)
        continue
      }
      if (credential === undefined) {
        entry.inflight = Math.max(0, entry.inflight - 1)
        this.reportFailure(chosen.hash, 'session_dead')
        skipped.add(chosen.hash)
        continue
      }
      return {
        hash: chosen.hash,
        uidShort: chosen.uidShort,
        ...chosen.nickname === undefined ? {} : { nickname: chosen.nickname },
        credential,
        /** Idempotent: a request that throws after a successful release must not double-count. */
        release: (() => {
          let released = false
          return () => {
            if (released) return
            released = true
            entry.inflight = Math.max(0, entry.inflight - 1)
          }
        })(),
      }
    }
  }

  /** The next account by the configured strategy. */
  #pick(candidates) {
    // Stable order by the same short id the card shows, so the rotation is
    // reproducible across restarts and readable in a log line.
    const ordered = [...candidates].sort((a, b) => a.uidShort.localeCompare(b.uidShort))
    if (this.settings.strategy === 'least-busy') {
      let best = ordered[0]
      let bestLoad = this.entries.get(best.hash)?.inflight ?? 0
      for (const account of ordered) {
        const load = this.entries.get(account.hash)?.inflight ?? 0
        // Strictly-less, so a tie keeps the earliest account in the stable
        // order — a deterministic answer beats a fairer-looking one that
        // changes between two identical requests.
        if (load < bestLoad) {
          best = account
          bestLoad = load
        }
      }
      return best
    }
    // Round-robin: resume after the last hash handed out. A cursor that names an
    // account no longer in the pool (removed, excluded, cooling) simply matches
    // nothing and the rotation restarts from the first entry, which is the
    // behaviour a one-member pool needs anyway.
    const index = ordered.findIndex(account => account.hash === this.cursor)
    return ordered[(index + 1) % ordered.length]
  }

  /** Clear an account's failure streak and cooldown: the upstream accepted it. */
  reportSuccess(hash) {
    if (typeof hash !== 'string') return
    const entry = this.entries.get(hash)
    if (entry === undefined) return
    entry.failures = 0
    entry.cooldownUntilMs = 0
    entry.cooldownReason = undefined
  }

  /**
   * Park an account after a refusal the next request should not repeat.
   *
   * Which refusals park an account, and for how long, is the whole point of the
   * classification in `upstream.js`:
   *
   * - `soft_rate` — throttled. A short cool-down is enough, and the account is
   *   fully usable afterwards.
   * - `hard_credit` — the balance is gone. It will not come back within a
   *   throttle window, so this uses the (much longer) credit cool-down.
   * - `session_dead` / `account_restricted` — the token or the account is
   *   refused. Parking it keeps a pool with one dead member from failing every
   *   request; the human is told separately by the card's stale-session mark.
   * - everything else (`server`, `client`, `no_such_model`, `not_found`) is
   *   either the gateway's problem or the request's, and says nothing about the
   *   account — parking on those would burn a healthy account for five minutes
   *   over one 500.
   */
  reportFailure(hash, kind) {
    const baseMinutes = kind === 'hard_credit'
      ? this.settings.creditCooldownMinutes
      : kind === 'soft_rate' || kind === 'session_dead' || kind === 'account_restricted'
        ? this.settings.cooldownMinutes
        : 0
    const entry = this.#entry(hash)
    if (baseMinutes === 0) return
    entry.failures += 1
    // Bounded exponential backoff: an account that keeps failing is parked
    // longer each time, but never beyond a multiple of the configured window —
    // an unbounded factor would let one bad afternoon hide an account forever.
    const factor = Math.min(2 ** Math.min(entry.failures - 1, 8), MAX_BACKOFF_FACTOR)
    entry.cooldownUntilMs = this.now() + baseMinutes * 60_000 * factor
    entry.cooldownReason = kind
  }

  /** Whether every account is parked, and the earliest moment one returns. */
  availability(accounts) {
    const nowMs = this.now()
    let earliest
    for (const account of accounts) {
      const entry = this.entries.get(account.hash)
      if (entry === undefined || entry.cooldownUntilMs <= nowMs) return { available: true, earliestMs: nowMs }
      if (earliest === undefined || entry.cooldownUntilMs < earliest) earliest = entry.cooldownUntilMs
    }
    return { available: accounts.length > 0, earliestMs: earliest ?? nowMs }
  }

  /** Forget cooldowns; the card's "clear" button. */
  clearCooldowns() {
    for (const entry of this.entries.values()) {
      entry.cooldownUntilMs = 0
      entry.cooldownReason = undefined
      entry.failures = 0
    }
  }

  /**
   * Why nothing could be handed out, for the refusal message.
   *
   * The shim has to tell three different situations apart, and only the pool
   * can: nothing is signed in (a 401 the card fixes by signing in), everything
   * is parked (a 429 that clears itself, with an honest Retry-After), or every
   * candidate was already tried on this request (a real upstream failure the
   * caller should see as such). Guessing between them at the call site would
   * turn a five-minute throttle into "you are not signed in".
   */
  async exhaustion(triedHashes = new Set()) {
    const accounts = await this.accounts.list()
    if (accounts.length === 0) return { reason: 'signed-out' }
    const nowMs = this.now()
    const exhaustible = this.settings.enabled
      ? accounts
      : accounts.filter(account => account.active === true)
    if (exhaustible.length === 0) return { reason: 'signed-out' }
    const cooling = []
    let allExpired = true
    for (const account of exhaustible) {
      if (account.expired !== true) allExpired = false
      const entry = this.entries.get(account.hash)
      if (entry !== undefined && entry.cooldownUntilMs > nowMs) cooling.push(entry.cooldownUntilMs)
    }
    if (cooling.length === exhaustible.length) {
      return { reason: 'cooldown', retryAfterMs: Math.max(1000, Math.min(...cooling) - nowMs) }
    }
    if (allExpired) return { reason: 'expired' }
    return { reason: triedHashes.size > 0 ? 'tried' : 'unavailable' }
  }

  /**
   * Drop runtime state for accounts that no longer exist.
   *
   * Called after a removal, so a later account that happens to hash the same
   * (impossible in practice, but the map would otherwise grow without bound
   * across a long session) does not inherit a stale cooldown.
   */
  prune(knownHashes) {
    for (const hash of [...this.entries.keys()]) {
      if (!knownHashes.has(hash)) this.entries.delete(hash)
    }
    if (this.cursor !== undefined && !knownHashes.has(this.cursor)) this.cursor = undefined
  }

  /**
   * The card's view: one row per stored account, with the pool's opinion of it.
   *
   * Tokens never appear here; the account store's `list()` already keeps them
   * out and this adds only counters and a deadline.
   */
  async snapshot() {
    const accounts = await this.accounts.list()
    const nowMs = this.now()
    return accounts.map(account => {
      const entry = this.entries.get(account.hash)
      const cooling = entry !== undefined && entry.cooldownUntilMs > nowMs
      return {
        hash: account.hash,
        uidShort: account.uidShort,
        ...account.nickname === undefined ? {} : { nickname: account.nickname },
        active: account.active === true,
        expired: account.expired === true,
        excluded: this.settings.excluded.includes(account.hash),
        inflight: entry?.inflight ?? 0,
        coolingDown: cooling,
        ...cooling ? { cooldownUntilMs: entry.cooldownUntilMs } : {},
        ...cooling && entry.cooldownReason !== undefined ? { cooldownReason: entry.cooldownReason } : {},
        failures: entry?.failures ?? 0,
      }
    })
  }
}

/** Create one variant's pool. */
export function createAccountPool(options) {
  return new AccountPool(options)
}
