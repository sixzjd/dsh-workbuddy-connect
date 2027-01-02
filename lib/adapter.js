/**
 * The WorkBuddy pi-ai provider: one loopback-backed adapter per variant route,
 * registered into the Harness LLM seam.
 *
 * The profile is assembled by hand rather than through dsh-llm-pi-ai's internal
 * `resolveProfiles()`: that helper is not part of the package's public export
 * surface, so hand-assembly is the only supported path and every newly required
 * field must be adopted here explicitly.
 *
 * @module dsh-workbuddy-connect/adapter
 */
import { createProvider } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { clampMaxTokensToContext } from '@earendil-works/pi-ai/api/simple-options'
import { transformMessages } from '@earendil-works/pi-ai/api/transform-messages'
import { resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai'
import { normalizeCredits } from './upstream.js'
import { reasoningFields, withCatalogDisplay } from './thinking.js'
import { WORKBUDDY_MODEL_IDENTITY, modelIdentityKeysOf } from './variants.js'

export { WORKBUDDY_MODEL_IDENTITY, modelIdentityKeysOf }

/** Provider idle ceiling while one stream read is outstanding. */
export const WORKBUDDY_STREAM_IDLE_TIMEOUT_MS = 300_000

// The host validates the requested tier strictly. A route-wide default
// would reject models with no reasoning control or a different set of tiers.
function defaultEffort(info) {
  const { thinkingLevelMap } = reasoningFields(info ?? {})
  if (!thinkingLevelMap) return undefined
  const preferred = info.reasoning.defaultEffort
  return thinkingLevelMap[preferred] ?? thinkingLevelMap.high ?? Object.values(thinkingLevelMap).find(Boolean)
}

function withEffort(options, effort) {
  return options.reasoningEffort == null && effort ? { ...options, reasoningEffort: effort } : options
}

// pi-ai budgets before converting history for OpenAI. With zero replay usage
// this charges even foreign thinking that its converter drops after a switch.
// Recheck only a squeezed request, up to pi-ai's near-window answer allowance.
const RECOVERY_LIMIT = 32_768

function replayBudget(model, context, limit) {
  // Models.streamSimple has already folded the system prompt and tools into
  // the transcript. Use this pi-ai version's own cross-model conversion.
  let messages = transformMessages(context.messages, model)
  if (/^deepseek-v4\.1-flash(?:-paid|-sg)?$/.test(model.id)) {
    // Flash reports prompt usage without the full replayed reasoning cost.
    // Only discount native thinking in the estimate. Plain text (including
    // converted thinking in older pi-ai), images and tool calls still count.
    messages = messages.map(message => message.role === 'assistant'
      ? { ...message, content: message.content.filter(block => block.type !== 'thinking') }
      : message)
  }
  return clampMaxTokensToContext(model, { messages }, limit)
}

function workBuddyCompletionsApi() {
  const api = openAICompletionsApi()
  return {
    ...api,
    streamSimple(model, context, options) {
      const limit = Math.min(options?.maxTokens ?? model.maxTokens, model.maxTokens, RECOVERY_LIMIT)
      return api.streamSimple(model, context, {
        ...options,
        async onPayload(payload, resolved) {
          if (payload.max_tokens < limit) {
            const budget = replayBudget(model, context, limit)
            // Let DSH compact instead of sending a silent one-token request.
            // An explicitly requested small cap (e.g. a probe) still wins.
            if (budget < Math.min(1024, limit)) {
              throw new Error('WorkBuddy context window exceeded. Please compact the conversation.')
            }
            if (budget > payload.max_tokens) payload = { ...payload, max_tokens: budget }
          }
          return await options?.onPayload?.(payload, resolved) ?? payload
        },
      })
    },
  }
}

/**
 * Image-request budgets at the dsh-llm-pi-ai defaults.
 *
 * They bound requests to models whose catalog entry declares `supportsImages`;
 * text-only models never receive images.
 */
const REQUEST_IMAGE_BUDGETS = {
  maxRequestImageBytes: 20971520,
  // DSH 0.3 divides the base64 allowance across this many images.
  requestImageBudgetCount: 20,
  maxRequestImages: 50,
  imageOffloadCountQuantum: 10,
  requestImagePixelBudget: 4194304,
  requestImageMaxBytes: 1048576,
}

/**
 * Inert pi-ai auth plane.
 *
 * The WorkBuddy routes authenticate only through the shim shared secret
 * resolved per request by `resolveApiKey`, so pi-ai's own credential lifecycle
 * and ambient discovery must never manufacture a credential for them.
 */
const INERT_AUTH = {
  credentials: {
    async read() {},
    async list() {
      return []
    },
    async modify() {
      throw new Error('dsh-workbuddy-connect: the WorkBuddy routes have no pi-ai credential lifecycle')
    },
    async delete() {},
  },
  authContext: {
    async env() {},
    async fileExists() {
      return false
    },
  },
}

/** No per-token pricing is knowable for a subscription quota; report zero. */
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

/**
 * The suffix appended to a model's display name so its billing rate is visible
 * wherever the name is shown.
 *
 * The separator is a middle dot rather than a hyphen or colon: model names
 * already contain hyphens (`GLM-5.3-Flash`, `Deepseek-V4.1-Flash`), so a hyphen
 * separator would be ambiguous about where the name ends and the rate begins.
 */
/** Build one pi-ai model descriptor pointing at the loopback shim. */
function toPiModel(info, baseUrl, modelIdentity) {
  const reasoning = reasoningFields(info)
  return {
    id: info.id,
    name: info.name,
    api: 'openai-completions',
    provider: modelIdentity,
    baseUrl,
    input: info.supportsImages === true ? ['text', 'image'] : ['text'],
    ...reasoning,
    cost: NO_COST,
    contextWindow: info.contextWindow,
    maxTokens: info.maxTokens,
    compat: {
      // pi-ai cannot infer WorkBuddy's field spelling from the shim's random
      // loopback URL, so name the upstream-required field explicitly.
      maxTokensField: 'max_tokens',
      // pi-ai only emits `reasoning_effort` when this is set. Without it the
      // effort selector in the composer would silently do nothing.
      supportsReasoningEffort: reasoning.thinkingLevelMap !== undefined,
    },
  }
}

/**
 * The WorkBuddy route's adapter: `PiAiAdapter` with the billing rate folded
 * into the catalog answers it returns to the DSH model pickers.
 *
 * `listModels()` and `resolveModel()` build their answers straight from the
 * pi-ai descriptors, which carry no billing fact, so the rate is layered on
 * here by looking the model up in the live catalog. Both overrides delegate to
 * `super` and then rewrite only the display fields, so streaming, capability
 * resolution, and effort mapping stay exactly as `dsh-llm-pi-ai` implements
 * them.
 */
class WorkBuddyPiAiAdapter extends PiAiAdapter {
  constructor(catalog, adapterOptions) {
    super(adapterOptions)
    this.catalog = catalog
  }

  /** Catalog entry for one model id, or undefined when the catalog omits it. */
  infoFor(model) {
    return this.catalog.current().find(entry => entry.id === model)
  }

  async listModels(provider) {
    const models = await super.listModels(provider)
    return models.map(model => {
      const info = this.infoFor(model.id)
      if (info === undefined) return model
      return { ...model, name: withCatalogDisplay(model.name, info, normalizeCredits) }
    })
  }

  describe(resolved, info) {
    if (!info) return resolved
    const model = { ...resolved, name: withCatalogDisplay(resolved.name, info, normalizeCredits) }
    if (model.reasoning) model.reasoning = { ...model.reasoning, defaultEffort: defaultEffort(info) }
    return model
  }

  async resolveModel(provider, model, signal) {
    const info = this.infoFor(model)
    return this.describe(await super.resolveModel(provider, model, signal), info)
  }

  async prepareCall(provider, model, signal) {
    // Keep the chosen default and the host's frozen model snapshot together.
    const info = this.infoFor(model)
    const call = await super.prepareCall(provider, model, signal)
    const effort = defaultEffort(info)
    return {
      ...call,
      model: this.describe(call.model, info),
      stream: options => call.stream(withEffort(options, effort)),
    }
  }

  stream(options) {
    return super.stream(withEffort(options, defaultEffort(this.infoFor(options.model))))
  }
}

/**
 * Assemble the adapter.
 *
 * The provider's `getModels` reads the live catalog, and every model's
 * `baseUrl` is re-resolved per read so the shim's port applies from the first
 * snapshot after startup.
 *
 * @param {object} options
 * @param {object} options.shim The running loopback shim.
 * @param {object} options.catalog The live catalog.
 * @param {string} [options.providerId] Provider id to register.
 * @param {string} [options.displayName] Human-facing provider name.
 * @param {string} [options.modelIdentity] Identity every model of this route advertises.
 * @param {() => object|undefined} [options.resolveAttachments] Attachment service lookup.
 */
export function createWorkBuddyAdapter(options) {
  const { shim, catalog } = options
  const providerId = options.providerId ?? 'workbuddy'
  const displayName = options.displayName ?? 'WorkBuddy'
  // The model identity is shared by both regions on purpose: pi-ai keeps a
  // historical thinking block only when the message names the same provider,
  // api AND model id, so a transcript that crosses the region boundary would
  // otherwise be replayed as plain text — and a replayed transcript is a much
  // larger one, which is what makes it stop fitting its window.
  const modelIdentity = options.modelIdentity ?? WORKBUDDY_MODEL_IDENTITY
  // The registry must publish the identity as an EXTRA key of this route: the
  // stamped `model.provider` is what pi-ai resolves the provider by, so a
  // region that does not publish it answers every request with
  // `Unknown provider: workbuddy` before a byte is sent.
  const registryKeys = modelIdentityKeysOf(providerId, modelIdentity)

  const buildModels = () => {
    // The OpenAI SDK pi-ai drives appends `/chat/completions` to baseURL,
    // so the shim's routes line up with the `/v1` prefix in place.
    const baseUrl = `${shim.baseUrl()}/v1`
    return catalog.current().map(info => toPiModel(info, baseUrl, modelIdentity))
  }

  const base = createProvider({
    id: providerId,
    name: displayName,
    auth: {
      apiKey: {
        name: 'WorkBuddy shim shared secret',
        async resolve({ credential }) {
          const apiKey = credential?.key
          return apiKey === undefined || apiKey.length === 0 ? undefined : { auth: { apiKey }, source: displayName }
        },
      },
    },
    models: buildModels(),
    api: workBuddyCompletionsApi(),
  })

  // `getModels` is delegated to a live read: stream dispatch still runs through
  // the constructed provider, while the catalog answer tracks the refresh.
  const provider = { ...base, getModels: () => buildModels() }

  /**
   * One profile per published registry key.
   *
   * The `piProvider` is what actually lands in pi-ai's registry, and that map
   * is keyed on `piProvider.id` — NOT on the profile's own `provider` field. So
   * the identity key needs a provider object that *claims* that id: the
   * route's own provider under a second id, so the models, baseUrl, api and
   * auth the request runs with stay this region's and nothing about the
   * gateway is duplicated.
   *
   * Sharing the very same object under both keys would register the route id
   * twice and leave the stamped identity unresolved — every request in that
   * region would fail with `Unknown provider: workbuddy` before a byte is
   * sent.
   */
  const profileFor = (key) => ({
    provider: key,
    displayName,
    streamIdleTimeoutMs: WORKBUDDY_STREAM_IDLE_TIMEOUT_MS,
    // Gateway failover and the single 11102 retry already happen inside the shim.
    retryPolicy: resolveRetryPolicy({ mode: 'normal', maxRetries: 1 }, 'dsh-workbuddy-connect retryPolicy'),
    configuredMaxTokens: new Map(),
    // Required since 0.1.5-alpha.2; the live catalog only exposes models the
    // upstream actually served, so there is never a per-model failure to report.
    modelErrors: new Map(),
    ...REQUEST_IMAGE_BUDGETS,
    piProvider: key === providerId ? provider : { ...provider, id: key },
  })

  // A single source for BOTH the initial map and `invalidate`: an `invalidate`
  // that rebuilt only the route key would silently re-break the identity key.
  const buildProfiles = () => new Map(registryKeys.map(key => [key, profileFor(key)]))

  let profiles = buildProfiles()

  const adapter = new WorkBuddyPiAiAdapter(catalog, {
    profiles: () => profiles,
    auth: INERT_AUTH,
    // Resolve the shim's per-process shared secret as the OpenAI apiKey so
    // pi-ai sends it as `Authorization: Bearer <shared-secret>`. The shim
    // validates this before forwarding and resolves the real WorkBuddy token
    // itself via the store, so the secret never reaches upstream.
    resolveApiKey: async () => shim.token(),
    // Image inputs reach the wire through the host's durable attachment
    // service: dsh-llm-pi-ai refuses any request carrying an image without
    // it, so the adapter must be handed the service the same way the sibling
    // connectors hand it. The lookup is lazy so a host without one never
    // fails plugin startup.
    ...options.resolveAttachments === undefined ? {} : { resolveAttachments: options.resolveAttachments },
  })

  return {
    adapter,
    invalidate: () => {
      profiles = buildProfiles()
    },
  }
}
