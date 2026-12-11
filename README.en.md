# DSH WorkBuddy Connect

[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com) [![npm version](https://img.shields.io/npm/v/@sixzjd/dsh-workbuddy-connect)](https://www.npmjs.com/package/@sixzjd/dsh-workbuddy-connect) [![npm downloads](https://img.shields.io/npm/dm/@sixzjd/dsh-workbuddy-connect)](https://www.npmjs.com/package/@sixzjd/dsh-workbuddy-connect) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[简体中文](./README.md) | **English**

Integrate models from both the international and Chinese editions of WorkBuddy into [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness). A single plugin serves both editions: the **settings card** holds two providers, with a separate credential and model catalog for each.

| Variant | provider id | Card tab | Upstream site |
|---|---|---|---|
| International | `workbuddy-global` | 国际版 | www.workbuddy.ai |
| China | `workbuddy` | 国内版 | www.codebuddy.cn |

> **Free models follow the live catalog**: the plugin reads the upstream's current multiplier, not a hard-coded list. Models at `x0.00` get a "free" badge; when a promotion ends the badge disappears and the card's multiplier updates with it.
>
> Measured 2026-12-06: the international edition has `hy4-flash` and `deepseek-v4.1-flash` free; the China edition has `hy4-flash` free.

## Why a plugin instead of a plain provider

WorkBuddy's gateway is a closed interface that only admits the official client, and DSH's native adapter cannot reach it:

1. **User-Agent gate** — the gateway routes by UA and refuses `deepseek-harness/*` with business code `11128`. DSH's own adapter hardcodes that UA.
2. **The first message must be `system`** — the international deployment answers `400 / 11128` otherwise.
3. **Field dialects** — a `developer` role, a `store` field, an object-shaped `tool_choice`, the `max_completion_tokens` alias, a bare-string `stop`, non-string tool-call `arguments`: each one is refused by the upstream.
4. **A set of client-identity and session-identifier headers** — `X-Product`, `X-Domain`, `X-User-Id`, `X-Enterprise-Id`/`X-Tenant-Id`, `X-IDE-*`, and **three conversation headers that are validated together** (`X-Conversation-ID`, `X-Conversation-Request-ID`, `X-Conversation-Message-ID`) — supplying only one of them still answers `11128`.

So the plugin puts a **loopback shim** between the host and the upstream: pi-ai speaks plain OpenAI-completions to the shim, and the shim speaks WorkBuddy to the gateway.

```
DSH (pi-ai)  ──OpenAI protocol──▶  shim  ──WorkBuddy protocol──▶  gateway
```

**The real token never leaves the machine** and is never handed to pi-ai: the shim resolves it from the credential store itself.

## Features

- **Two authentication methods**:
  - **Device authorization** (the primary path) — press "Sign in to WorkBuddy" on the card, which opens the WorkBuddy authorization page; returning to the card completes the sign-in. No API key anywhere. The access token refreshes five minutes before it expires; a failed refresh still serves the not-yet-expired token, so a working session is not interrupted.
  - **Import from the desktop app** (the shortcut) — when the WorkBuddy desktop app is installed and already signed in, the card offers "Import from the desktop app": the plugin adopts the desktop app's own session instead of a browser round trip. The desktop app stores its token encrypted (since 5.6.0), and the plugin **asks the desktop app's own native module** for the key rather than carrying any build-specific constant. The option does not appear when the app is absent, signed out, or unable to answer. **It stays available while you are signed in too** — the desktop app re-signs in and rotates its session behind the plugin's back, which invalidates the copy the plugin holds; one more import adopts the new session without signing out first.
- **Clear session-expiration feedback** — when the upstream refuses the credential (because the desktop app rotated its session, say), the card states it instead of keeping a "signed in" badge over a token nobody can use.
- **Account restrictions are reported separately from dead sessions** — the two cases need different handling: only a failed credential can be fixed by signing in again or re-importing. A restriction (business code `11140`) states that re-importing and re-signing-in cannot help and that only an appeal lifts it: measured 2026-11-08, a freshly refreshed token was refused identically, and so was the official desktop app on the same account.
- **Two independent realms** — each keeps its own credential file, route, saved catalog and quota. A `workbuddy.ai` token is invalid on `codebuddy.cn` and vice versa; the two never cross.
- **Three-tier model catalog fallback (live → saved → fallback)** — the card says which one is in force: "live list (updated …)", "saved list", or "built-in list (not yet updated from WorkBuddy)". A failed refresh keeps its reason on the card, and the list can be refreshed by hand.
- **Model toggles** — search by name or id, switch individual models, or enable/disable all at once; a disabled model disappears from DSH's model picker.
- **Pricing multipliers and free-model badges** — the upstream multiplier rides the model name (`Deepseek-V4.1-Flash · x0.00`), and a free model carries a "free" badge. A lapsed promotion is not kept on display as a current price — the plugin marks it "price unavailable" instead.
- **Quota detail** — one row per package with "remaining / total + a bar", its expiry and the next cycle refresh. The **cycle** capacity is read, not the pool: the pool still reports "nothing used, everything left" once a monthly resource is spent.
- **Context-window switch** — send the upstream's default window (300K) or its largest one (1M); the two variants keep their own setting.
- **Fast switching between accounts** — each edition (China / international) keeps its own account list; switching takes effect immediately without repeating device authorization. Adding an account means signing in once, or importing one from the desktop app's saved sessions. China and international accounts are invisible to each other, since their tokens are not interchangeable and mixing them would only fail at request time. Signing out removes only the current account and keeps the others. Account files are named by a hash of the uid, and the card shows only the first 8 characters, so a screenshot never exposes the full identifier.
- **Configurable reasoning effort** — a model gets an effort control only when the upstream declares one; a row that declares its effort in the singular form is folded onto the full ladder instead of losing the control entirely.
- **Concurrency limit** — bound how many requests may be in flight upstream at once; extras queue. Unlimited by default, which is exactly how the plugin behaved before the setting existed. A queued request that is cancelled (tab closed, turn aborted) leaves the queue immediately and never holds a slot.
- **Account-pool rotation** — rotate requests across the accounts saved for this edition, switching away from one that is throttled, out of credits, or whose session died, and cooling it down for a while. Off by default; even when on it **never moves the active account** — rotation only decides which account sends a given request, while the dropdown, the quota panel and catalog fetches keep following the one you picked. Cooldowns are in-memory and go away on restart.

## Install

Requires DSH core `0.2.0-rc.2` or newer, and Node.js `^22.19.0 || >=24.0.0`.

```sh
# install from npm (recommended)
dsh plugin --profile desktop add @sixzjd/dsh-workbuddy-connect

# from a local checkout
dsh plugin --profile desktop add "file:/absolute/path/接入workbuddy"
```

Swap `--profile` for the profile you use (`web` / `desktop` / `tui`); web, desktop and tui stay independent. The desktop edition is strongly recommended because DSH Desktop can check for updates.

**Why npm**: DSH's update check needs a versioned package source (`name@version`). An npm install gives the plugin page a version to compare against the registry, so it can offer an update. A GitHub or local-path install still works, but there is no version to compare, so the plugin page will not offer updates — upgrading means reinstalling by hand.

> **Restart DSH after installing.** A plugin is loaded at boot from `package.json → dsh.profile.bundles`; the hot-reload receiver covers client modules, not the bundle itself.

## Use

1. DSH → Settings → Plugins → expand the **WorkBuddy** card.
2. The card has two tabs, 国际版 / 国内版, each with a status dot in front of it (green = signed in, grey = signed out). The international edition is selected by default.
3. Press "Sign in to WorkBuddy" and complete the WorkBuddy authorization in the new tab; if the desktop app is installed, "Import from the desktop app" does it in one click.
4. Come back: the card reads "Signed in" and the model catalog refreshes itself.
5. Pick a model in the composer's model picker — the international edition currently has free models.

Switch to the 国内版 tab to manage the China line against `codebuddy.cn`; the two editions keep their own credential, catalog, quota and switches.

### Concurrency and account-pool rotation

Under "Current account" the card has a "Concurrency & account pool" block. Both capabilities are **off by default, so an upgrade changes nothing**.

| Setting | Default | Effect |
| --- | --- | --- |
| Concurrency | Unlimited | How many requests may be in flight upstream at once; extras queue, and a cancelled waiter (tab closed, turn aborted) leaves the queue immediately. |
| Per account | Unlimited | With the pool on, the in-flight ceiling for each account. Meaningless with the pool off. |
| Account pool rotation | Off | When on, requests are rotated across **every** account saved for this edition. |
| Rotation | Round-robin | "Round-robin" cycles a stable account order; "Least busy" picks the account with the fewest requests in flight. |
| Failover | 2 accounts | How many accounts one request may try. |
| Throttle / credit cooldown | 5 min / 60 min | A throttle or dead session parks the account for the first; an exhausted balance for the second. Repeated failures back off 2×/4×, capped at 4×. |

Behaviour worth knowing:

- **Rotation never changes the active account.** The account selected in the dropdown stays selected: the quota panel and catalog refreshes keep using it, and rotation only decides **which account sends a given request**. A background token refresh of a non-active account does not write `active.json` either.
- **Only account-scoped refusals rotate.** Throttling, exhausted credits, a dead session or a restricted account move on to the next account. A context-length refusal, a withdrawn model, a malformed request or a gateway fault would fail identically elsewhere, so the original error is reported instead (with "tried N accounts" attached).
- **Cooldowns live in memory.** Restarting the plugin clears them and nothing about them is ever written to the settings file; the card has a "Clear cooldowns" button.
- **When the whole pool is cooling down**, the request is answered locally with `429` and a `Retry-After` instead of going upstream.
- **Excluding** an account removes it from rotation only; it can still be selected by hand as the active account.
- Cooldown, in-flight count and exclusion state are shown live on each pool account's row.

## Data and privacy

Every file the plugin owns lives in one place: `<profile>/.dsh-workbuddy-connect/`

```text
<profile>/.dsh-workbuddy-connect/
├── .workbuddy-auth.json          # China credential ({version, region, auth{…}, account{…}})
├── .workbuddy-ai-auth.json       # international credential
├── .workbuddy-settings.json      # China settings (model toggles, context window, concurrency, pool)
├── .workbuddy-ai-settings.json   # international settings
├── accounts/
│   ├── cn/<uidHash>.json         # one file per China account; active.json names the current one
│   └── global/<uidHash>.json     # international
└── state/
    ├── .workbuddy-catalog.json          # China catalog, saved per account
    ├── .workbuddy-ai-catalog.json       # international catalog
    ├── .workbuddy-app-version.json      # China App-version cache
    └── .workbuddy-ai-version.json       # international App-version cache
```

Credential files are `0600`, the directory is `0700`, and every write goes through a temporary file plus a rename, so no reader ever sees a half-written document.

The data directory follows the profile (the one under `$DSH_HOME/profiles/` that declares this plugin) and falls back to the Harness home; `DSH_WORKBUDDY_DATA_DIR` overrides either.

**A credential comes from exactly one of two places**: the plugin's own device-authorization login (the primary path), or the "Import from the desktop app" button the user presses. The latter reads the desktop app's own encrypted session — the key comes from that app's native module on the spot, the plugin carries no build-specific constant, and the key is **never written to disk**. The plugin works fine without the desktop app.

## Implementation notes

| Area | What it does |
|---|---|
| Sign-in | `POST {base}/v2/plugin/auth/state?platform=CLI` → poll `GET {base}/v2/plugin/auth/token?state=`; business code `11217` means "still waiting". One cookie jar per attempt, so two concurrent logins cannot answer for each other. |
| Refresh | `POST {base}/v2/plugin/auth/token/refresh` with `X-Refresh-Token` and `X-Auth-Refresh-Source: workbuddy` |
| Chat | `POST {base}/v2/chat/completions`, SSE; `choices[0].delta.reasoning_content` carries the thinking |
| Catalog | `GET {base}/v3/config` (**first**); the legacy `/v2/enterprises/personal/models` and `/console/enterprises/personal/models` are fallbacks only — the legacy document serves the CLI channel's roster, which swaps the free `hy4-preview-f` (x0.00) for the paid `hy4-preview` (x0.29) under the same display name |
| Quota | `POST {base}/v2/billing/meter/get-user-resource`, reading `CycleCapacity*` and `*Precise` |
| Error codes | `14018` credits exhausted (terminal, not a throttle) · `14003` model-scoped throttle · `6004` account volume limit · `12153` dead session · `11140` **account restricted by the upstream** (not a credential problem; only an appeal lifts it) · `11128` channel refused · `11133` parameters refused · `11101` non-streaming |
| Loopback safety | binds `127.0.0.1` only; checks Host and Origin; a random per-process bearer secret; accepts `application/json` only; a 32 MiB body ceiling |
| Desktop session | `AES-256-GCM`, a 12-byte nonce and a 16-byte tag, over a length-prefixed transcript of the scheme, suite, keyId and framing; the key is `sha256(the base64 string the desktop app's native module returns)` and lives in memory only |

**The model identity** is a subtle trap: models of both regions advertise the same identity `workbuddy`, while the **routes** are `workbuddy` and `workbuddy-global`. pi-ai keeps a historical thinking block only when provider, api AND model id all match, so the identity has to be shared for a transcript that crosses the region boundary — but the identity must also be a registry key in *every* region, or the international route answers every request with `Unknown provider: workbuddy`. Both halves are needed for either to work.

**The upstream API is stateless**: each request must include the full conversation history. The plugin does not perform conversation compaction itself.

**One more easy thing to get wrong**: `supportsImages` is a *platform* flag, not a capability — the upstream marks nearly every row `true`, including the models that cannot take an image at all. The image capability therefore has its own table, reviewed id by id; otherwise both errors are live: offering an image to a text-only model (which the provider refuses only after the message is already durable) and refusing one to a model that can take it.

**And one that only bites the China edition**: the upstream's channel check reads the **opening of a message line** and refuses a line that starts with a client identity that is not theirs (`400 / 11128`, "Illegal API invocation from an unapproved channel") — and the harness system prompt opens with exactly "You are an AI agent powered by DSH." So every CN message was blocked, while the international edition never ran that check and was unaffected.

There are three layers to this, and skipping any one of them brings the failure back:

1. **system messages** — refused when the marker opens the first line (a line above it, or one leading space, gets through: it is a literal prefix).
2. **assistant messages** — the same check, anchored to a line start. This case is particularly difficult to diagnose: **if an assistant response reproduces the system prompt, every later turn of that conversation is rejected** while the plugin code stays untouched. That is exactly the reported case — turn 1 fine, turn 2 (after switching INTL → CN) refused.
3. **content shape** — `content` is either a string or an array of parts (`[{type:'text',text:…}]`), and **both** are checked. A string-only sanitizer is silently inert on the array shape.

The plugin therefore rewrites that sentence to "You are an AI coding assistant.": whole-content replacement in system messages, opening-line-only in assistant messages (**mid-sentence mentions are left alone** — measured, they are not refused), **user and tool messages are never touched** (that is the human's own text, and rewriting it would corrupt the conversation), and in array content only the `text` of text parts is rewritten, preserving images and the rest of the structure. The international path benefits from it too.

**The channel identity expires on its own**: the version in the client identity comes from the local desktop app, and the app updates itself (measured that evening: 5.7.6 → 5.8.4, CLI 2.156.0 → 2.161.0). The identity is therefore re-resolved every 10 minutes instead of being fixed for the lifetime of the process — otherwise the host keeps presenting a version the gateway has moved past.

## Development

```sh
node test/smoke.mjs     # regression cases for the pure logic
```

The plugin is **plain ESM JavaScript with no build step**.

**Use a `link:` dependency while developing, not a `file:` one**:

```json
"dsh-workbuddy-connect": "link:/absolute/path/接入workbuddy"
```

A `file:` dependency is *hard-linked* into `node_modules`, and an editor that replaces the file breaks the link — the change never reaches the profile. A `link:` dependency is a real symlink, so an edit is live after a page reload. Both install the same package; the difference is only this one.

A change to the bundle layer (`package.json` / `cordis.patch.yml`) needs a DSH restart: a plugin is loaded at boot from `dsh.profile.bundles`, and the hot-reload receiver covers client modules, not the bundle itself.

## Credits and licence

The upstream behaviour was measured against the live deployments and cross-checked against these open-source implementations:

- [masknull/dsh-workbuddy-connect](https://github.com/masknull/dsh-workbuddy-connect) (MIT) — the two-variant connector skeleton
- [dingminhua/dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy) (MIT) — the model identity and registry keys
- [corrinehu/dsh-workbuddy-connect](https://github.com/corrinehu/dsh-workbuddy-connect) (MIT) — the header values
- [ardeyouxipianyi/workbuddy2api-hub](https://github.com/ardeyouxipianyi/workbuddy2api-hub) — the upstream request shape and model catalogs

Released under the [MIT](./LICENSE) licence. This repository is a community adapter with no affiliation to WorkBuddy, Tencent or DeepSeek.

## Disclaimer

- WorkBuddy's interface comes from the upstream: it may change, throttle or block callers at any time, which can break this plugin partly or entirely.
- This tool is for personal study and research, driving **your own** WorkBuddy account. Do not resell it or use it beyond personal, reasonable use. By using it you accept the consequences — account limits, lost quota, service interruption — and agree to WorkBuddy's terms of service.
- The author accepts no liability for any direct or indirect loss arising from the use or misuse of this plugin. WorkBuddy, DeepSeek and other names and trademarks mentioned here belong to their respective owners and are used only to describe compatibility.
