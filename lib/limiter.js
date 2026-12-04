/**
 * A counting gate on how many upstream chats may be in flight at once.
 *
 * Why this exists: the WorkBuddy gateways throttle per account, and the harness
 * happily starts several turns at once (a compaction beside a live turn, two
 * sessions in two tabs). Those land as concurrent `chat/completions` calls from
 * one process, which the upstream reads as one client flooding it — so the fix
 * belongs here, before the request leaves, not in a retry loop after it fails.
 *
 * Semantics that matter:
 *
 * - **`0` means unlimited.** Every install has no gate until somebody asks for
 *   one, so the default value has to mean "off" rather than "block everything".
 * - **Lowering the limit never disturbs work in flight.** A turn already
 *   streaming when the user drops the limit from 8 to 1 must finish; the gate
 *   only stops *admitting* until the count falls back under the new ceiling.
 *   Killing live streams to honour a settings change would lose output the user
 *   already paid for.
 * - **A queued request that is abandoned must not keep its place.** The client
 *   can close the tab or cancel the turn while it waits, and the caller passes
 *   that cancellation in as an AbortSignal. A waiter that is dropped has never
 *   held a slot, so nothing has to be given back — which is exactly why
 *   `acquire` resolves to `null` instead of a release function in that case.
 *
 * @module dsh-workbuddy-connect/limiter
 */

/** Largest concurrency the settings accept; beyond this a local gate is meaningless. */
export const MAX_CONCURRENCY = 32

/**
 * Clamp a stored concurrency value to one the gate can honour.
 *
 * Applies to both the global and the per-account ceiling, and to both the read
 * path (a hand-edited settings file) and the write path (a card request).
 */
export function normalizeConcurrencyLimit(value, max = MAX_CONCURRENCY) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  const whole = Math.trunc(value)
  if (whole <= 0) return 0
  return Math.min(whole, max)
}

/**
 * The concurrency settings a variant stores: one global ceiling and an optional
 * per-account one.
 *
 * Two numbers rather than one because they answer different questions: the
 * global one protects the gateway from this process as a whole, while the
 * per-account one keeps a pool from aiming every parallel turn at the single
 * account it happens to prefer.
 */
export function normalizeConcurrency(input) {
  const source = typeof input === 'object' && input !== null ? input : {}
  return {
    global: normalizeConcurrencyLimit(source['global']),
    perAccount: normalizeConcurrencyLimit(source['perAccount'], 8),
  }
}

/**
 * One queued waiter.
 *
 * Kept as a plain record so the aborted listener can be removed from exactly
 * the entry it was attached to, and so a waiter can be skipped without being
 * confused with a released slot.
 */
class Waiter {
  constructor(resolve) {
    this.resolve = resolve
    /** Set once this waiter has been admitted or abandoned; never reused. */
    this.settled = false
    this.onAbort = undefined
    this.signal = undefined
  }
}

export class ConcurrencyLimiter {
  /**
   * @param {number} [limit] Maximum concurrent holders; `0` means unlimited.
   */
  constructor(limit = 0) {
    this.limit = normalizeConcurrencyLimit(limit)
    this.active = 0
    /** FIFO: the order requests arrived in is the order they are admitted. */
    this.waiting = []
  }

  /**
   * Adopt a new ceiling.
   *
   * Raising it admits as many waiters as the new room allows straight away;
   * lowering it only stops further admissions. Returns whether the value
   * changed, so a caller can skip work when it did not.
   */
  setLimit(limit) {
    const next = normalizeConcurrencyLimit(limit)
    if (next === this.limit) return false
    this.limit = next
    this.#drain()
    return true
  }

  /** Current occupancy, for the card and for tests. */
  stats() {
    // `waiting` can hold entries that were cancelled and left in place for the
    // next drain to skip, so the honest queue length counts only live waiters.
    // Reporting the array length would keep a closed tab's request on the card
    // as "queued" until some other request happened to release a slot.
    let queued = 0
    for (const waiter of this.waiting) if (!waiter.settled) queued += 1
    return { limit: this.limit, active: this.active, queued }
  }

  /** Whether another holder may be admitted right now. */
  #hasRoom() {
    return this.limit === 0 || this.active < this.limit
  }

  /**
   * Wait for a slot.
   *
   * Resolves to a release function once admitted, or to `null` when the
   * request was abandoned while queued (or was already abandoned on entry).
   * The release function is idempotent: a caller that also throws must not be
   * able to hand back two slots for one request.
   */
  acquire(signal) {
    if (signal?.aborted === true) return Promise.resolve(null)
    if (this.#hasRoom()) {
      this.active += 1
      return Promise.resolve(this.#releaseOnce())
    }
    return new Promise((resolve) => {
      const waiter = new Waiter(resolve)
      waiter.signal = signal
      // A waiter that is cancelled is marked settled and left in the queue;
      // `#drain` skips settled entries. Removing it here instead would mean
      // splicing the array on every cancel, and the queue stays short.
      if (signal !== undefined && signal !== null) {
        waiter.onAbort = () => {
          if (waiter.settled) return
          waiter.settled = true
          resolve(null)
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      this.waiting.push(waiter)
    })
  }

  /**
   * Hand one slot back, then admit whoever is waiting.
   *
   * Called through the release closure only, so `active` can never drift below
   * zero from a double release.
   */
  #release() {
    if (this.active > 0) this.active -= 1
    this.#drain()
  }

  /** A release function that does nothing the second time it is called. */
  #releaseOnce() {
    let released = false
    return () => {
      if (released) return
      released = true
      this.#release()
    }
  }

  /**
   * Admit waiters while there is room.
   *
   * Settled waiters are dropped; an admitted one gets its abort listener
   * detached first, because a queued request that has already started is
   * cancelled by the caller's own signal handling, not by this queue.
   */
  #drain() {
    while (this.waiting.length > 0 && this.#hasRoom()) {
      const waiter = this.waiting.shift()
      if (waiter.settled) continue
      waiter.settled = true
      if (waiter.onAbort !== undefined && waiter.signal !== undefined && waiter.signal !== null) {
        try {
          waiter.signal.removeEventListener('abort', waiter.onAbort)
        } catch {
          // A signal that is already torn down cannot fire again.
        }
      }
      this.active += 1
      waiter.resolve(this.#releaseOnce())
    }
  }
}

/** Create a gate at one variant's configured ceiling. */
export function createConcurrencyLimiter(limit = 0) {
  return new ConcurrencyLimiter(limit)
}
