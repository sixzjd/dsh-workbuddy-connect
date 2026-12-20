/**
 * WorkBuddy credential storage and device-authorization login.
 *
 * Every credential the plugin holds comes from the device-authorization flow
 * below, which is what makes this store's write paths the whole story: a login
 * writes one, and a refresh replaces one. Nothing here reads a file the
 * WorkBuddy desktop app wrote, so the plugin works whether or not that app is
 * installed and wherever it happens to keep its state.
 *
 * Two details of the login are load-bearing:
 *
 * - **One cookie jar per attempt.** The CN gateway tags the `auth/state`
 *   response with a routing cookie and correlates the browser's completion with
 *   the state it issued, so the state request and every later poll must present
 *   the same jar. A shared jar would let two concurrent logins (the CN and
 *   international cards) answer for each other.
 * - **A pending login is not an error.** `auth/token` answers HTTP 200 with
 *   business code 11217 while the human has not finished, so the envelope's
 *   code — not the HTTP status — decides pending from complete.
 *
 * @module dsh-workbuddy-connect/auth
 */
import { randomBytes, createHash } from 'node:crypto'
import { readFileSync, mkdirSync, renameSync, writeFileSync, openSync, closeSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveChatIdentity } from './identity.js'
import { realmOf, regionOf } from './upstream.js'
import { createAccountStore, uidHashOf } from './accounts.js'
import { workbuddyPluginDataDir } from './paths.js'

/** The one provenance a stored credential can have: this plugin's own login. */
export const WORKBUDDY_CREDENTIAL_SOURCE = 'login'

/** Basename of the plugin-owned credential file inside the plugin's data directory. */
export const WORKBUDDY_AUTH_FILENAME = '.workbuddy-auth.json'

/** Basename of the international variant's credential file. */
export const WORKBUDDY_AI_AUTH_FILENAME = '.workbuddy-ai-auth.json'

/** The on-disk document version this writer produces. */
const OWN_FORMAT_VERSION = 1

/** Upstream host per realm; both serve the identical plugin login paths. */
const LOGIN_BASE = {
  cn: 'https://www.workbuddy.cn',
  global: 'https://www.workbuddy.ai',
}

// Keep state, browser authorization, cookie jar, polling and account lookup on
// the same product site. The shared CN gateway can redirect to CodeBuddy.
const LOGIN_ORIGIN = LOGIN_BASE

/** Login round trips are interactive; a slow one is dead, not merely slow. */
const LOGIN_TIMEOUT_MS = 30_000

/** Business code `auth/token` returns while the browser half is unfinished. */
export const LOGIN_PENDING_CODE = 11217

/**
 * Community-derived renewal policy (magpie's WorkBuddy provider).
 *
 * A browser sign-in's access token lives about 28 days and its refresh token
 * about 30. WorkBuddy spends a refresh token when it renews and hands out a
 * new one with a new window, so a sign-in that is only used while its access
 * token still has plenty left would be signed out after a month. A long-lived
 * sign-in is therefore renewed ahead of its end, or once its access token is
 * a day old, and a short-lived one keeps the ordinary near-expiry margin.
 */
const AHEAD_MS = 10 * 86400 * 1000
const AGED_MS = 86400 * 1000
const LONG_MS = 2 * AHEAD_MS
const AHEAD_RETRY_MS = 60 * 1000
const AHEAD_RETRY_MOST = 30 * 60 * 1000
/** How long a process waits for another host's renewal lock. */
const REFRESH_LOCK_WAIT_MS = 20 * 1000
/** A lock older than this was left by a host that died. */
const REFRESH_LOCK_STALE_MS = 60 * 1000
/** Refusals kept on disk: a revoked refresh token is not spent again. */
const REFUSAL_KEEP_MS = 60 * 86400 * 1000
const REFUSAL_LIMIT = 64

/** Claims of a JWT-shaped token, or undefined. The signature is not checked. */
function claimsOf(token) {
  const segment = String(token ?? '').split('.')[1]
  if (!segment) return undefined
  try {
    const parsed = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'))
    return isDocument(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** How long an access token was minted to live, in ms; 0 when unknown. */
function lifeOfMs(credential) {
  const claims = claimsOf(credential?.accessToken)
  const iat = Number(claims?.iat)
  const exp = Number(claims?.exp)
  return iat > 0 && exp > iat ? (exp - iat) * 1000 : 0
}

/** How long ago an access token was issued, in ms; 0 when unknown. */
function ageOfMs(credential) {
  const iat = Number(claimsOf(credential?.accessToken)?.iat)
  return iat > 0 ? Math.max(0, Date.now() - iat * 1000) : 0
}

/** Digest used to remember a refusal without keeping the token itself. */
function refusalDigest(refreshToken) {
  return createHash('sha256').update(String(refreshToken)).digest('hex').slice(0, 32)
}

/** Build the renewed credential from a refresh answer, keeping unknown fields. */
function applyRefreshOutcome(credential, outcome, now = Date.now()) {
  const refreshed = {
    ...credential,
    accessToken: outcome.accessToken,
    ...outcome.refreshToken === undefined || outcome.refreshToken === '' ? {} : { refreshToken: outcome.refreshToken },
    expiresAtMs: outcome.expiresInSec !== undefined
      ? now + outcome.expiresInSec * 1000
      : credential.expiresAtMs,
    ...outcome.domain === undefined || outcome.domain === '' ? {} : { domain: outcome.domain },
    source: WORKBUDDY_CREDENTIAL_SOURCE,
  }
  if (outcome.refreshExpiresAtMs !== undefined && outcome.refreshExpiresAtMs > 0) {
    refreshed.refreshExpiresAtMs = outcome.refreshExpiresAtMs
  } else if (outcome.refreshExpiresInSec !== undefined && outcome.refreshExpiresInSec > 0) {
    refreshed.refreshExpiresAtMs = now + outcome.refreshExpiresInSec * 1000
  } else if (outcome.refreshToken !== undefined && outcome.refreshToken !== ''
    && outcome.refreshToken !== credential.refreshToken) {
    // A new refresh token whose end the answer does not state ends when its
    // own claims say; unknown is better than keeping the old token's end.
    const exp = Number(claimsOf(outcome.refreshToken)?.exp)
    if (exp > 0) refreshed.refreshExpiresAtMs = exp * 1000
    else delete refreshed.refreshExpiresAtMs
  }
  return refreshed
}

/** Path of the state issuer, relative to the realm's base URL. */
const AUTH_STATE_PATH = '/v2/plugin/auth/state?platform='

function authTokenPath(state) {
  return `/v2/plugin/auth/token?state=${encodeURIComponent(state)}`
}

function loginAccountPath(state) {
  return `/v2/plugin/login/account?state=${encodeURIComponent(state)}`
}

/** Normalized WorkBuddy credential, timestamps in epoch milliseconds. */
export function isDocument(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value) {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Normalize an expiry that may arrive in seconds or milliseconds. */
function expiryToMs(value) {
  if (!Number.isFinite(value) || value <= 0) return 0
  return value > 1e12 ? value : value * 1000
}

/**
 * Parse a WorkBuddy credential document in either on-disk layout: the nested
 * form `{"auth":{...},"account":{...}}` this plugin writes and the flat form
 * hand-written files use. Returns undefined when the document carries no access
 * token.
 */
export function parseWorkBuddyAuth(text) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!isDocument(parsed)) return undefined
  let auth
  let identity
  if (isDocument(parsed['auth'])) {
    auth = parsed['auth']
    identity = isDocument(parsed['account']) ? parsed['account'] : {}
  } else {
    auth = parsed
    identity = parsed
  }
  const accessToken = typeof auth['accessToken'] === 'string' ? auth['accessToken'] : ''
  if (accessToken === '') return undefined
  const refreshExpiresAtMs = typeof auth['refreshExpiresAt'] === 'number' ? expiryToMs(auth['refreshExpiresAt']) : undefined
  const enterpriseId = optionalString(identity['enterpriseId'])
  const nickname = optionalString(identity['nickname'])
  const realm = optionalString(parsed['region']) ?? optionalString(auth['realm'])
  return {
    accessToken,
    refreshToken: typeof auth['refreshToken'] === 'string' ? auth['refreshToken'] : '',
    expiresAtMs: typeof auth['expiresAt'] === 'number' ? expiryToMs(auth['expiresAt']) : 0,
    ...refreshExpiresAtMs === undefined ? {} : { refreshExpiresAtMs },
    domain: optionalString(auth['domain']) ?? '',
    ...realm === undefined ? {} : { region: realm.trim().toLowerCase() === 'global' ? 'global' : 'cn' },
    uid: optionalString(identity['uid']) ?? '',
    ...enterpriseId === undefined ? {} : { enterpriseId },
    ...nickname === undefined ? {} : { nickname },
    source: WORKBUDDY_CREDENTIAL_SOURCE,
  }
}

/**
 * Serialize the plugin-owned document in the nested cross-tool layout.
 *
 * `expiresAt` is written in **seconds**, matching the published format this
 * one comes from: the two write the same file, so a value in the wrong unit
 * would be read as an expiry decades away rather than rejected. Readers here
 * accept either unit, which is what makes that safe.
 */
function ownDocument(credential) {
  const region = realmOf(credential)
  return {
    version: OWN_FORMAT_VERSION,
    region,
    auth: {
      accessToken: credential.accessToken,
      refreshToken: credential.refreshToken,
      expiresAt: Math.floor(credential.expiresAtMs / 1000),
      ...credential.refreshExpiresAtMs === undefined ? {} : { refreshExpiresAt: Math.floor(credential.refreshExpiresAtMs / 1000) },
      domain: credential.domain,
      realm: region,
    },
    account: {
      uid: credential.uid,
      ...credential.enterpriseId === undefined ? {} : { enterpriseId: credential.enterpriseId },
      ...credential.nickname === undefined ? {} : { nickname: credential.nickname },
    },
  }
}

/** Write a JSON document atomically: a temporary file renamed over the target. */
export function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, path)
}

/** Read a JSON document, or undefined when it is absent or unreadable. */
export function readJsonFile(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (isDocument(parsed)) return parsed
  } catch {
    // An absent or malformed file is simply "no document".
  }
  return undefined
}

/**
 * Credential store with demand-driven refresh.
 *
 * Refresh policy: refresh only when the access token is inside the margin (or
 * already expired), and keep the refreshed credential in the plugin-owned file.
 * A failed refresh still returns a not-yet-expired token, so an unreachable
 * refresh endpoint does not take down a working session.
 */
export class WorkBuddyCredentialStore {
  /**
   * @param {object} options
   * @param {object} [options.variant] The variant this store belongs to.
   * @param {string} [options.ownPath] Explicit credential path.
   * @param {(credential: object) => Promise<object>} options.refresh Upstream refresh.
   * @param {number} [options.refreshMarginMs] Refresh this long before expiry.
   */
  constructor(options) {
    this.variant = options.variant
    this.refresh = options.refresh
    this.refreshMarginMs = options.refreshMarginMs ?? 5 * 60 * 1000
    this.dataDir = options.dataDir ?? workbuddyPluginDataDir()
    this.ownPath = options.ownPath ?? join(
      this.dataDir,
      options.variant ? options.variant.authFilename : WORKBUDDY_AUTH_FILENAME,
    )
    /**
     * The realm's account list.
     *
     * `ownPath` stays meaningful: it is the single-file location this store used
     * before accounts existed, and it is where a downgrade would look. Imports
     * from it are additive, so the two layouts agree instead of competing.
     */
    this.accounts = createAccountStore({ realm: options.variant?.region ?? 'cn', dataDir: this.dataDir })
    this.inflight = undefined
    /** Ahead-renewal failures: refresh-token digest -> retry-after ms. */
    this.aheadHeld = new Map()
  }

  /**
   * Read the active credential, importing the pre-upgrade file on first use.
   *
   * The import runs at read time rather than in a constructor so it cannot make
   * construction fail: a status read must never be the thing that breaks the
   * card.
   */
  async #activeWithMigration() {
    const active = await this.accounts.active()
    if (active !== undefined) return active
    if (await this.accounts.importLegacyFile(this.ownPath)) return this.accounts.active()
    return undefined
  }

  /** The plugin-owned credential path, for diagnostics. */
  ownAuthPath() {
    return this.ownPath
  }

  /**
   * Read the stored credential without refreshing anything.
   *
   * A credential belonging to the other realm is refused rather than used: one
   * plugin serves both products, and sending one realm's token to the other's
   * endpoint would leak it across products.
   */
  async current() {
    const credential = await this.readOwn()
    if (credential === undefined || this.variant === undefined) return credential
    const region = realmOf(credential)
    if (region !== this.variant.region) {
      throw new Error(
        `${this.variant.displayName} holds a ${region === 'cn' ? 'WorkBuddy (CN)' : 'WorkBuddy AI'} credential`
        + ` (domain ${JSON.stringify(credential.domain)}) in ${this.ownPath};`
        + ` sign in again for ${this.variant.appName}, or remove that file`,
      )
    }
    return credential
  }

  /**
   * Persist a credential a login just obtained. This is the store's only write
   * path besides refresh; the login route is its only caller.
   */
  async save(credential) {
    if (this.variant !== undefined) {
      const region = realmOf(credential)
      if (region !== this.variant.region) {
        throw new Error(
          `refusing to store a ${region === 'cn' ? 'WorkBuddy (CN)' : 'WorkBuddy AI'} credential`
          + ` for ${this.variant.displayName}`,
        )
      }
    }
    await this.accounts.save(credential)
    // The single-file copy is kept in step as well: it is what a downgrade
    // reads, and what the "import the desktop session" path already wrote.
    await this.saveOwn(credential)
  }

  /**
   * The credential to send upstream: {@link current}, refreshed on demand.
   * Single-flight, so parallel requests share one refresh.
   */
  async resolve() {
    const credential = await this.current()
    if (credential === undefined) {
      const app = this.variant?.appName ?? 'WorkBuddy'
      throw new Error(
        `workbuddy: not signed in to ${app}; sign in from the plugin's settings card`
        + ` (the credential is stored at ${this.ownPath})`,
      )
    }
    // A refresh token WorkBuddy already refused must not be spent again. The
    // access token it was paired with may still work until its own expiry, so
    // keep serving that while it is valid; only a credential that can no
    // longer be used is reported as needing a fresh sign-in.
    if (this.#refusedEntry(credential.refreshToken) !== undefined) {
      if (credential.expiresAtMs > Date.now() + 30_000) return credential
      const error = new Error(
        'workbuddy: this sign-in was revoked by WorkBuddy; sign in again from the settings card,'
        + ' or switch to another saved account',
      )
      error.refreshFailure = 'credential'
      throw error
    }
    if (!this.needsRefresh(credential)) return credential
    return this.refreshShared(credential, false)
  }

  /**
   * Renew a credential the upstream just refused, even when its access token
   * still looks valid locally.
   *
   * A 401 can mean the session was rotated away while the stored expiry had
   * not lapsed yet (for example the desktop app signed in again). Retrying
   * with the same token never helps; a refresh token can mint a new one. The
   * error carries `refreshFailure`: 'credential' when the refresh endpoint
   * refused the refresh token (sign in again), 'transient' for a network or
   * upstream outage that is worth retrying later.
   */
  async forceRefresh(credential) {
    return this.refreshShared(credential, true)
  }

  /**
   * Single-flight refresh: concurrent callers presenting the same old
   * credential share one refresh call. A forced caller that finds only an
   * ordinary refresh in flight waits for it, and asks again only if that
   * ordinary refresh did not produce a new access token.
   */
  async refreshShared(credential, force) {
    // A caller can arrive with a credential snapshot that another request or
    // a fresh sign-in has already renewed in the store. Refreshing that stale
    // snapshot again would spend an old refresh token for nothing and can make
    // a working account look refused. Adopt the newer stored credential when
    // it belongs to the same account and has a different access token.
    if (force) {
      // Compare with that account's own stored copy, not only the active one:
      // a check-in or a card refresh of a saved but non-active account reaches
      // this path with a snapshot the store may already have renewed.
      let stored
      try { stored = await this.accounts.credential(credential.uid) } catch { stored = undefined }
      if (stored !== undefined
        && (stored.accessToken !== credential.accessToken || stored.refreshToken !== credential.refreshToken)) {
        // Only a usable newer access token ends the call here; one that is
        // already expired still needs a refresh, using the newer snapshot.
        if (stored.accessToken !== credential.accessToken && !this.needsRefresh(stored)) return stored
        credential = stored
      }
    }
    // A refresh token WorkBuddy said is revoked stays refused: spending it
    // again just gets the same answer (and on the community's evidence can
    // keep an entire token family revoked). A new sign-in has other tokens.
    const refused = this.#refusedEntry(credential.refreshToken)
    if (refused !== undefined) {
      const error = new Error(
        `workbuddy: this sign-in was revoked by WorkBuddy (${refused.reason || 'refresh token refused'});`
        + ' sign in again from the settings card',
      )
      error.refreshFailure = 'credential'
      error.knownRefusal = true
      throw error
    }
    const key = `${credential.uid}\u0000${credential.accessToken}\u0000${credential.refreshToken}`
    const current = this.inflight
    if (current !== undefined && current.key === key) {
      if (current.force || !force) return current.promise
      try {
        const result = await current.promise
        if (result?.accessToken !== credential.accessToken) return result
      } catch {
        // The ordinary refresh failed; fall through to a forced attempt.
      }
    }
    const promise = this.refreshNow(credential, force).finally(() => {
      if (this.inflight?.promise === promise) this.inflight = undefined
    })
    this.inflight = { key, force, promise }
    return promise
  }

  /**
   * Adopt a credential the desktop app holds: renew it once before storing it,
   * so the plugin owns its own refresh chain and the app and the plugin never
   * present the same one-time refresh token. A credential refused by WorkBuddy
   * is not stored; a transient failure leaves the current account intact.
   */
  async adopt(credential) {
    const owned = await this.#withRefreshLock(credential.uid, async () => {
      // Importing the same desktop file twice must not spend its refresh token
      // again when the store already holds the renewed credential.
      const stored = await this.accounts.credential(credential.uid).catch(() => undefined)
      if (stored !== undefined
        && (stored.accessToken !== credential.accessToken || stored.refreshToken !== credential.refreshToken)
        && !this.isRefused(stored) && !this.needsRefresh(stored)) {
        await this.accounts.activate(stored.uid)
        await this.saveOwn(stored)
        return stored
      }
      let adopted = { ...credential, source: WORKBUDDY_CREDENTIAL_SOURCE }
      if (typeof credential.refreshToken === 'string' && credential.refreshToken !== '') {
        try {
          const outcome = await this.refresh(credential)
          adopted = applyRefreshOutcome(credential, outcome)
        } catch (error) {
          if (error?.refreshFailure === 'credential') {
            this.#recordRefusal(credential.refreshToken, String(error?.message ?? error))
            const wrapped = new Error(
              `workbuddy: WorkBuddy refused this sign-in (${String(error?.message ?? error)}); sign in again from the settings card`,
            )
            wrapped.refreshFailure = 'credential'
            throw wrapped
          }
          throw error
        }
      }
      if (!adopted.refreshToken || adopted.refreshToken === credential.refreshToken) {
        throw new Error('WorkBuddy did not issue an independent refresh token. Sign in using the browser.')
      }
      await this.save(adopted)
      return adopted
    })
    return owned
  }

  /** Read-only sign-in summary; never refreshes and never throws. */
  async status() {
    try {
      const credential = await this.current()
      if (credential === undefined) return { state: 'signed-out' }
      return {
        state: 'signed-in',
        expiresAtMs: credential.expiresAtMs,
        ...credential.refreshExpiresAtMs === undefined ? {} : { refreshExpiresAtMs: credential.refreshExpiresAtMs },
        ...credential.nickname === undefined ? {} : { nickname: credential.nickname },
        ...credential.domain === '' ? {} : { domain: credential.domain },
        region: realmOf(credential),
      }
    } catch (error) {
      // A realm mismatch (or an unreadable file) is a *diagnosable* signed-out
      // state, not a silent one: the user needs the path to the file that is
      // wrong, and which product it actually belongs to.
      return { state: 'signed-out', reason: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Sign out completely.
   *
   * This used to remove only the active account. With several saved, the
   * account store's "promote another on removal" behaviour turned "退出登录"
   * into a silent switch: the card showed "signed in" again on its next poll,
   * and requests went out under an account the user had just signed out of.
   * Sign-out means ALL accounts for this edition, plus the downgrade copy.
   *
   * Deleting individual accounts is the separate "删除当前" action.
   */
  async logout() {
    await this.accounts.clear()
    // The single-file copy kept for downgrades would otherwise be migrated back
    // on the very next read, making "退出登录" / "清除全部" a no-op. Sign-out and
    // clear are the ONLY operations that are allowed to remove it.
    try {
      const { rm } = await import('node:fs/promises')
      await rm(this.ownPath, { force: true })
    } catch {
      // Nothing to remove, or a filesystem error: signing out is idempotent.
    }
  }

  // Keep saved accounts usable without changing the selected account.
  async renewSavedAccounts() {
    for (const row of await this.accounts.list()) {
      if (row.active) continue
      try {
        const c = await this.accounts.credential(row.hash)
        if (!c?.refreshToken || c.source === 'desktop-app' || this.isRefused(c)) continue
        if (this.needsRefresh(c)) await this.refreshShared(c, false)
      } catch {
        // A failure on one account must not block the others.
      }
    }
  }

  needsRefresh(credential) {
    if (credential.expiresAtMs <= 0) return true
    if (Date.now() + this.refreshMarginMs >= credential.expiresAtMs) return true
    return this.#aheadDue(credential)
  }

  /**
   * Whether a long-lived sign-in should be renewed before its access token is
   * near its end: it is inside the last ten days, or its access token is a day
   * old. Desktop copies are never renewed ahead here; import adopts them by
   * renewing once, so the plugin owns its own chain.
   */
  #aheadDue(credential) {
    if (typeof credential.refreshToken !== 'string' || credential.refreshToken === '') return false
    if (typeof credential.refreshExpiresAtMs === 'number' && credential.refreshExpiresAtMs > 0
      && credential.refreshExpiresAtMs <= Date.now()) return false
    if (credential.source === 'desktop-app') return false
    if (lifeOfMs(credential) < LONG_MS) return false
    const left = credential.expiresAtMs - Date.now()
    if (left <= 0) return false
    const due = left <= AHEAD_MS || ageOfMs(credential) >= AGED_MS
    if (!due) return false
    const held = this.aheadHeld.get(refusalDigest(credential.refreshToken))
    return !(held !== undefined && held.until > Date.now())
  }

  /** Remember a failed ahead renewal so the next request does not ask again at once. */
  #aheadFailed(credential) {
    const key = refusalDigest(credential.refreshToken)
    const previous = this.aheadHeld.get(key)
    const attempts = previous === undefined ? 1 : Math.min(6, (previous.attempts ?? 0) + 1)
    const wait = Math.min(AHEAD_RETRY_MS * 2 ** (attempts - 1), AHEAD_RETRY_MOST)
    this.aheadHeld.set(key, { attempts, until: Date.now() + wait })
  }

  /** The persisted refusals map, read fresh so another host's refusal is seen. */
  #refusalPath() {
    return join(this.dataDir, 'state', 'refresh-refusals.json')
  }

  #readRefusals() {
    const document = readJsonFile(this.#refusalPath())
    const entries = document?.entries
    return isDocument(entries) ? entries : {}
  }

  #refusedEntry(refreshToken) {
    if (typeof refreshToken !== 'string' || refreshToken === '') return undefined
    const entry = this.#readRefusals()[refusalDigest(refreshToken)]
    if (!isDocument(entry)) return undefined
    if (typeof entry.at === 'number' && Date.now() - entry.at > REFUSAL_KEEP_MS) return undefined
    return entry
  }

  #recordRefusal(refreshToken, reason) {
    if (typeof refreshToken !== 'string' || refreshToken === '') return
    const entries = { ...this.#readRefusals() }
    const key = refusalDigest(refreshToken)
    entries[key] = { at: entries[key]?.at ?? Date.now(), reason: String(reason).includes('12153') ? '12153 refresh token revoked' : 'refresh token refused' }
    const kept = Object.entries(entries)
      .filter(([, entry]) => isDocument(entry) && Date.now() - (entry.at ?? 0) <= REFUSAL_KEEP_MS)
      .sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0))
      .slice(0, REFUSAL_LIMIT)
    try {
      writeJsonAtomic(this.#refusalPath(), { version: 1, entries: Object.fromEntries(kept) })
    } catch {
      // A refusal that cannot be persisted still holds for this process.
    }
  }

  #clearRefusal(refreshToken) {
    if (typeof refreshToken !== 'string' || refreshToken === '') return
    const entries = { ...this.#readRefusals() }
    const key = refusalDigest(refreshToken)
    if (!(key in entries)) return
    delete entries[key]
    try {
      writeJsonAtomic(this.#refusalPath(), { version: 1, entries })
    } catch {
      // Best effort only.
    }
  }

  /**
   * Run one renewal under a per-account file lock shared by every host that
   * uses this profile. Two hosts renewing the same rotating refresh token is
   * what WorkBuddy answers with 12153 "refresh token revoked".
   */
  async #withRefreshLock(uid, fn) {
    const dir = join(this.dataDir, 'state', 'refresh-locks')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const lockPath = join(dir, `${createHash('sha256').update(`workbuddy-refresh:${uid}`).digest('hex').slice(0, 32)}.lock`)
    const mine = JSON.stringify({ pid: process.pid, at: Date.now(), nonce: randomBytes(8).toString('hex') })
    const startedAt = Date.now()
    for (;;) {
      try {
        const fd = openSync(lockPath, 'wx', 0o600)
        try { writeFileSync(fd, mine) } finally { closeSync(fd) }
        break
      } catch (error) {
        if (error?.code !== 'EEXIST' && error?.code !== 'EPERM' && error?.code !== 'EACCES') throw error
      }
      let stale = false
      try { stale = Date.now() - statSync(lockPath).mtimeMs > REFRESH_LOCK_STALE_MS } catch {}
      if (stale) {
        try { unlinkSync(lockPath) } catch {}
        continue
      }
      if (Date.now() - startedAt > REFRESH_LOCK_WAIT_MS) {
        const error = new Error('workbuddy: another process is renewing this account; try again in a moment')
        error.refreshFailure = 'transient'
        throw error
      }
      await new Promise(resolve => setTimeout(resolve, 30 + Math.floor(Math.random() * 30)))
    }
    try {
      return await fn()
    } finally {
      try { if (readFileSync(lockPath, 'utf8') === mine) unlinkSync(lockPath) } catch {}
    }
  }

  // Only operational metadata. Never store response bodies, identifiers or credentials here.
  traceSession(credential, event) {
    try {
      const file = join(this.dataDir, 'state', 'sessions', this.variant?.region ?? 'unknown',
        uidHashOf(credential.uid) + '.json')
      const previous = readJsonFile(file)?.events
      const events = Array.isArray(previous) ? previous.slice(-63) : []
      events.push({ at: Date.now(), pid: process.pid, event })
      writeJsonAtomic(file, { version: 1, events })
    } catch { /* diagnostics must never affect sign-in */ }
  }

  async refreshNow(credential, force = false) {
    if (credential.refreshToken === '') {
      if (force) {
        const error = new Error('workbuddy: no refresh token is stored; sign in again from the settings card')
        error.refreshFailure = 'credential'
        throw error
      }
      if (credential.expiresAtMs > Date.now() + 30_000) return credential
      throw new Error('workbuddy: access token expired and no refresh token is stored; sign in again from the settings card')
    }
    try {
      // The spend AND the write-back happen under one per-account file lock
      // shared by every host using this profile. Inside the lock the store is
      // read again: a host that waited while another renewed takes the newer
      // credential instead of spending the old refresh token a second time;
      // the renewed token is stored before the lock is released, so the next
      // host always sees it.
      const refreshed = await this.#withRefreshLock(credential.uid, async () => {
        let snapshot = credential
        const stored = await this.accounts.credential(snapshot.uid).catch(() => undefined)
        if (stored !== undefined
          && (stored.accessToken !== snapshot.accessToken || stored.refreshToken !== snapshot.refreshToken)) {
          if (!this.needsRefresh(stored)) return stored
          snapshot = stored
        }
        const refused = this.#refusedEntry(snapshot.refreshToken)
        if (refused !== undefined) {
          const error = new Error(`workbuddy: this sign-in was revoked by WorkBuddy (${refused.reason || 'refresh token refused'})`)
          error.refreshFailure = 'credential'
          error.knownRefusal = true
          throw error
        }
        let outcome
        try {
          this.traceSession(snapshot, force ? 'forced-renew' : 'scheduled-renew')
          outcome = await this.refresh(snapshot)
        } catch (error) {
          this.traceSession(snapshot, error?.refreshFailure === 'credential' ? 'renew-refused' : 'renew-unavailable')
          // Publish the refusal before a waiting host can spend this token.
          if (error?.refreshFailure === 'credential') {
            this.#recordRefusal(snapshot.refreshToken, String(error.message))
          }
          throw error
        }
        const renewed = applyRefreshOutcome(snapshot, outcome)
        this.#clearRefusal(snapshot.refreshToken)
        // A refresh belongs to the credential snapshot it was issued for.
        // Compare against that account's own stored copy, not against whichever
        // account happens to be active now: a switch while a refresh was in
        // flight must not let the refresh undo it, and a non-active account
        // (check-in, for example) must still have its renewed token written
        // back. If the file already holds a newer login or refresh, leave it.
        const now = await this.accounts.credential(snapshot.uid).catch(() => undefined)
        if (now === undefined || now.accessToken !== snapshot.accessToken
          || now.refreshToken !== snapshot.refreshToken) return renewed
        // Write only this account's file; the active pointer is the user's choice.
        for (let attempt = 0; ; attempt++) {
          try {
            await this.accounts.update(renewed)
            this.traceSession(renewed, 'renew-saved')
            break
          } catch (error) {
            if (attempt >= 2) throw error
            await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)))
            const latest = await this.accounts.credential(snapshot.uid)
            if (latest?.refreshToken !== snapshot.refreshToken || latest?.accessToken !== snapshot.accessToken) return renewed
          }
        }
        // The legacy single-file copy is only for the active account.
        if ((await this.accounts.active())?.uid === snapshot.uid) await this.saveOwn(renewed)
        return renewed
      })
      return refreshed
    } catch (error) {
      if (error?.knownRefusal === true) {
        const wrapped = new Error(
          `workbuddy: this sign-in was revoked by WorkBuddy (${String(error?.message ?? error)});`
          + ' sign in again from the settings card',
        )
        wrapped.refreshFailure = 'credential'
        throw wrapped
      }
      // Only a refusal from WorkBuddy is remembered. A network error, a
      // timeout, a 429 or a 5xx leaves the refresh token usable for a retry.
      if (error?.refreshFailure !== 'credential' && !force) {
        this.#aheadFailed(credential)
      }
      if (!force && credential.expiresAtMs > Date.now() + 30_000) return credential
      const wrapped = new Error(
        `workbuddy: token refresh failed${force ? '' : ' and the access token is expired'} (${String(error)});`
        + " sign in again from the plugin's settings card",
      )
      // Only the refresh endpoint refusing the refresh token is a credential
      // problem. A timeout, a dropped connection or a 5xx is transient and
      // must not mark a possibly good account as signed out.
      wrapped.refreshFailure = error?.refreshFailure === 'credential' ? 'credential' : 'transient'
      throw wrapped
    }
  }

  /**
   * Whether WorkBuddy has refused this credential's refresh token, so the card
   * can say "sign in again" instead of showing a token that looks valid.
   */
  isRefused(credential) {
    return this.#refusedEntry(credential?.refreshToken) !== undefined
  }

  /** Remember a refusal for a credential the card already holds (tests/diagnostics). */
  noteRefusal(refreshToken, reason) {
    this.#recordRefusal(refreshToken, reason)
  }

  async saveOwn(credential) {
    // The plugin's data directory is created here rather than assumed: the first
    // write of a fresh install is what brings it into being.
    writeJsonAtomic(this.ownPath, ownDocument(credential))
  }

  async readOwn() {
    try {
      return await this.#activeWithMigration()
    } catch {
      // An unreadable account list means "not signed in". The only recovery
      // either way is to sign in again, and a status read must never be the
      // thing that breaks the card.
      return undefined
    }
  }
}

/** A minimal cookie jar, scoped to one login attempt. */
class LoginCookieJar {
  constructor() {
    this.cookies = new Map()
  }

  /** Record every cookie the response set, last write winning per name. */
  absorb(response) {
    for (const raw of response.headers.getSetCookie()) {
      const pair = raw.split(';', 1)[0] ?? ''
      const separator = pair.indexOf('=')
      if (separator <= 0) continue
      const name = pair.slice(0, separator).trim()
      const value = pair.slice(separator + 1).trim()
      if (name !== '') this.cookies.set(name, value)
    }
  }

  /** The Cookie header for this attempt, or undefined when it holds nothing. */
  header() {
    if (this.cookies.size === 0) return undefined
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
  }
}

/** One upstream `{code,msg,data}` reply, decoded tolerantly. */
async function readEnvelope(response) {
  const text = await response.text()
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`workbuddy login: upstream returned non-JSON (http ${response.status}): ${text.slice(0, 160)}`)
  }
  if (!isDocument(parsed)) {
    throw new Error(`workbuddy login: upstream returned an unexpected document (http ${response.status})`)
  }
  return {
    code: typeof parsed['code'] === 'number' ? parsed['code'] : 0,
    msg: typeof parsed['msg'] === 'string' ? parsed['msg'] : '',
    data: 'data' in parsed ? parsed['data'] : undefined,
  }
}

/**
 * Normalize a realm spelling, folding anything unrecognised onto CN so a
 * missing or mistyped value behaves like the deployment the plugin shipped for.
 */
export function normalizeLoginRegion(region) {
  return String(region ?? '').trim().toLowerCase() === 'global' ? 'global' : 'cn'
}

/**
 * The login client. One instance serves both cards; each attempt owns its own
 * cookie jar, keyed by the state it issued.
 */
export class WorkBuddyLoginClient {
  constructor(fetchImpl = globalThis.fetch) {
    this.fetchImpl = fetchImpl
    this.jars = new Map()
  }

  /** Request headers for one realm, carrying the attempt's cookies when it has any. */
  headers(region, jar) {
    const origin = LOGIN_ORIGIN[region]
    const cookie = jar?.header()
    return {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
      'Origin': origin,
      'Referer': `${origin}/`,
      'User-Agent': jar?.agent ?? 'WorkBuddy',
      ...cookie === undefined ? {} : { 'Cookie': cookie },
    }
  }

  /**
   * Issue one attempt: obtain the state and the URL the human must open.
   *
   * The response's cookies are retained under the returned state, because the
   * poll that finishes this attempt has to present them.
   */
  async begin(region) {
    const jar = new LoginCookieJar()
    const { clientVersion } = await resolveChatIdentity(region)
    jar.agent = 'WorkBuddy/' + clientVersion
    const response = await this.fetchImpl(`${LOGIN_BASE[region]}${AUTH_STATE_PATH}${region === 'global' ? 'workbuddy-ai' : 'workbuddy'}`, {
      method: 'POST',
      headers: { ...this.headers(region, jar), 'X-No-Authorization': 'true', 'X-No-User-Id': 'true',
        'X-No-Enterprise-Id': 'true', 'X-No-Department-Info': 'true' },
      body: '{}',
      signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
    })
    jar.absorb(response)
    const envelope = await readEnvelope(response)
    if (!response.ok || envelope.code !== 0) {
      throw new Error(`workbuddy login: auth state failed (http ${response.status}, code ${envelope.code}): ${envelope.msg.slice(0, 160)}`)
    }
    const data = isDocument(envelope.data) ? envelope.data : {}
    const state = optionalString(data['state'])
    const authUrl = optionalString(data['authUrl'])
    if (state === undefined || authUrl === undefined) {
      throw new Error('workbuddy login: auth state reply carried no state or authUrl')
    }
    const page = new URL(authUrl)
    if (page.protocol !== 'https:') throw new Error('workbuddy: insecure login URL')
    this.jars.set(state, jar)
    page.searchParams.set('version', clientVersion)
    page.searchParams.set('loginSessionId', randomBytes(16).toString('hex'))
    return { state, authUrl: page.href, region }
  }

  /** Drop a finished or abandoned attempt's jar. */
  forget(state) {
    this.jars.delete(state)
  }

  /** How many attempts currently hold a jar; diagnostics and tests. */
  pendingCount() {
    return this.jars.size
  }

  /**
   * Poll one attempt once. The caller drives the cadence.
   *
   * `pending` covers both "the human has not finished" (business code 11217)
   * and "the gateway refused this poll yet" (a 4xx while the browser half is
   * still open). A transport failure, or a 5xx, is a real error and is thrown:
   * retrying those as pending would hide an outage behind a spinner that never
   * resolves.
   */
  async poll(attempt) {
    const jar = this.jars.get(attempt.state)
    const response = await this.fetchImpl(
      `${LOGIN_BASE[attempt.region]}${authTokenPath(attempt.state)}`,
      { method: 'GET', headers: this.headers(attempt.region, jar), signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS) },
    )
    jar?.absorb(response)
    // A bounded observation of this poll: status, content type and business
    // code only. Tokens, the full state and cookies never enter diagnostics.
    const diagnostic = {
      httpStatus: response.status,
      contentType: (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase().slice(0, 80),
    }
    if (response.status >= 500) {
      throw new Error(`workbuddy login: token endpoint failed (http ${response.status})`)
    }
    if (response.status >= 400) return { status: 'pending', diagnostic }
    let envelope
    try {
      envelope = await readEnvelope(response)
    } catch {
      // A 2xx non-JSON body (an HTML error or login page) is not a completed
      // login. Keep polling, but record the content type so the card can say
      // what came back instead of spinning silently.
      return { status: 'pending', diagnostic }
    }
    diagnostic.code = envelope.code
    if (envelope.code === LOGIN_PENDING_CODE) return { status: 'pending', diagnostic }
    if (envelope.code !== 0) return { status: 'pending', diagnostic }
    const data = isDocument(envelope.data) ? envelope.data : {}
    const accessToken = optionalString(data['accessToken'])
    if (accessToken === undefined) return { status: 'pending', diagnostic }
    const tokens = {
      accessToken,
      refreshToken: optionalString(data['refreshToken']) ?? '',
      expiresInSec: typeof data['expiresIn'] === 'number' && data['expiresIn'] > 0 ? data['expiresIn'] : 0,
      domain: optionalString(data['domain']) ?? '',
    }
    return { status: 'complete', tokens, account: await this.fetchAccount(attempt, tokens.accessToken, jar, tokens.domain), diagnostic }
  }

  // The account directory may lag the one-time token exchange. Retry only
  // identity lookup (12151), never exchange the browser state a second time.
  async fetchAccount(attempt, accessToken, jar, domain) {
    for (let n = 0; n < 4; n++) {
      const response = await this.fetchImpl(
        `${LOGIN_BASE[attempt.region]}${loginAccountPath(attempt.state)}`,
        {
          method: 'GET',
          headers: { ...this.headers(attempt.region, jar), 'X-Domain': domain || new URL(LOGIN_BASE[attempt.region]).hostname,
            'X-No-User-Id': 'true', 'X-No-Enterprise-Id': 'true', 'Authorization': `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
        },
      )
      jar?.absorb(response)
      const envelope = await readEnvelope(response)
      if (envelope.code === 12151 && n < 3) {
        await new Promise(resolve => setTimeout(resolve, 400 * (n + 1)))
        continue
      }
      const data = isDocument(envelope.data) ? envelope.data : {}
      const uid = optionalString(data.uid)
      if (!response.ok || envelope.code !== 0 || !uid) {
        throw new Error(`WorkBuddy account lookup failed (http ${response.status}, code ${envelope.code})`)
      }
      const enterpriseId = optionalString(data.enterpriseId)
      const nickname = optionalString(data.nickname)
      return { uid, ...enterpriseId === undefined ? {} : { enterpriseId },
        ...nickname === undefined ? {} : { nickname } }
    }
  }
}

export { regionOf, realmOf }
