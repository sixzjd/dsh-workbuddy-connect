/**
 * Resolve a model's reasoning capability into pi-ai's `thinkingLevelMap`.
 *
 * The upstream's declared set wins outright: when it names a non-empty
 * `supportedEfforts`, exactly those values are offered and nothing else. A
 * row the upstream left undeclared gets no control at all — its selectable set
 * is client-side knowledge the catalog does not carry.
 *
 * The `off` slot is pi-ai's default level, and it is offered only when the
 * upstream declares `canDisableThinking: true`. Without that declaration the
 * slot is `null`, which hides it: a model that cannot disable thinking would
 * otherwise present "off" next to its only real level, with both putting the
 * same value on the wire — a control that looks like a choice and is not one.
 */
export function reasoningFields(info) {
  const reasoning = info.reasoning
  if (reasoning === undefined || reasoning.supports !== true) {
    // Not a reasoning model: pi-ai reads a falsy `reasoning` as "off only".
    return { reasoning: false }
  }
  const declared = reasoning.supportedEfforts
  if (declared === undefined || declared.length === 0) {
    // Undeclared: no thinking control, and no `reasoning_effort` on the wire.
    return { reasoning: false }
  }
  return {
    reasoning: true,
    thinkingLevelMap: {
      // undefined lets pi-ai omit reasoning_effort. A string would force
      // that tier even when the user explicitly picked Off.
      off: reasoning.canDisableThinking === true ? undefined : null,
      minimal: null,
      low: declared.includes('low') ? 'low' : null,
      medium: declared.includes('medium') ? 'medium' : null,
      high: declared.includes('high') ? 'high' : null,
      xhigh: declared.includes('xhigh') ? 'xhigh' : null,
      max: declared.includes('max') ? 'max' : null,
    },
  }
}

/** Separator between a model name and its billing suffix. */
const RATE_SEPARATOR = ' · '

/**
 * What the model seat shows in place of a rate the plugin cannot stand behind.
 *
 * The seat has no locale service (the adapter is a host seam), so this is a
 * literal; it matches the settings card's own wording for the same state.
 * Rendering it as WORDS rather than an empty slot: every other model in the
 * seat shows `· x0.3`, so a bare name where the rate should be reads as a
 * rendering bug.
 */
export const RATE_UNAVAILABLE = '价格暂不可用'

/**
 * The catalog display suffix: the billing rate followed by the declared promo
 * badges, or undefined when the row carries neither.
 *
 * A free row shows its rate and nothing else. `x0.00` already says "free", so
 * layering the promotion's own `Free now` label on top only repeats it
 * (`Hy4 flash · x0.00 · Free now`). The label is dropped rather than the rate,
 * because the rate is what makes the free tier comparable with the paid rows
 * beside it.
 *
 * @param {object} info A catalog model entry.
 * @param {(credits: string) => string|undefined} normalizeCredits Rate parser.
 * @returns {string|undefined} The suffix, or undefined when there is none.
 */
export function displaySuffix(info, normalizeCredits) {
  if (info.billing?.rateUnknown === true) return RATE_UNAVAILABLE
  const rate = normalizeCredits(info.billing?.credits)
  const free = info.billing?.free === true || rate === 'x0.00'
  const badges = free ? [] : (info.billing?.badges ?? [])
  const parts = [rate, ...badges].filter(part => part !== undefined && part !== '')
  // De-duplicated: a promotion's label is layered onto the row's own badge
  // list, and a row that already carried the same label would otherwise show
  // it twice (`Hy3 · x0.00 · Free now · Free now`).
  return parts.length === 0 ? undefined : [...new Set(parts)].join(RATE_SEPARATOR)
}

/**
 * Append the catalog display suffix to one model's display name.
 *
 * @param {string} name The model's own name.
 * @param {object} info The catalog entry.
 * @param {(credits: string) => string|undefined} normalizeCredits Rate parser.
 */
export function withCatalogDisplay(name, info, normalizeCredits) {
  const suffix = displaySuffix(info, normalizeCredits)
  return suffix === undefined ? name : `${name}${RATE_SEPARATOR}${suffix}`
}
