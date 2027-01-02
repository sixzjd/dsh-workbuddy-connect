# DSH WorkBuddy Connect

[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com) [![npm version](https://img.shields.io/npm/v/@sixzjd/dsh-workbuddy-connect)](https://www.npmjs.com/package/@sixzjd/dsh-workbuddy-connect) [![npm downloads](https://img.shields.io/npm/dt/@sixzjd/dsh-workbuddy-connect)](https://www.npmjs.com/package/@sixzjd/dsh-workbuddy-connect) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[简体中文](https://github.com/sixzjd/dsh-workbuddy-connect/blob/main/README.md) | **English**

[This project](https://github.com/sixzjd/dsh-workbuddy-connect) connects [**DeepSeek Harness**](https://github.com/deepseek-ai/deepseek-harness) (DSH) to WorkBuddy models without an API key. It supports automatic daily check-in and works with DSH `0.4.0-rc.2`.

You can use both editions at once. Each keeps its own accounts, model switches and daily check-in settings.

| Edition | DSH provider ID | Site |
| --- | --- | --- |
| Global | `workbuddy-global` | [workbuddy.ai](https://www.workbuddy.ai) |
| China | `workbuddy` | [workbuddy.cn](https://www.workbuddy.cn) |

## Installation

Requires DSH `0.2.0-rc.2` or later and Node.js `^22.19.0` or `>=24.0.0`.

**npm (recommended)** — Install with the command below to check for updates in the DSH desktop app.

```sh
dsh plugin --profile desktop add @sixzjd/dsh-workbuddy-connect
```

For the web app, replace `desktop` with `web`. Install the plugin separately for each profile.

**Plugin marketplace** — Search [Awesome DSH Plugin](https://awesome-dsh-plugin.com/) for `sixzjd/dsh-workbuddy-connect` or [open the plugin page](https://awesome-dsh-plugin.com/p/sixzjd/dsh-workbuddy-connect/) directly.

## Sign in

1. Quit and reopen DSH. Go to **Settings → WorkBuddy**, or open **Plugins → WorkBuddy Connector → Settings**.
2. Choose **Global** or **China** and click **Sign in to WorkBuddy**. Complete authorization in your browser. **Import from desktop** tries to renew the desktop session and may sign you out of the desktop app.
3. Once the catalog loads, open the corresponding WorkBuddy group in the model picker.

Select **WorkBuddy** in the left sidebar to manage accounts and models. The entry is visible by default. Toggle **Show WorkBuddy in the sidebar** under **Plugins → WorkBuddy Connector → Settings** for both editions.

The interface follows DSH's language setting and switches between Chinese and English immediately. The WorkBuddy bundle page in **Plugins** includes connection diagnostics for both editions, covering sign-in, registration, the local service, catalog refresh, and session state.

## Settings preview

These screenshots use sample accounts and simulated data. Models, rates and balances depend on your account.

| [![Account switching and daily check-in](https://raw.githubusercontent.com/sixzjd/dsh-workbuddy-connect/main/screenshots/accounts.png)](https://raw.githubusercontent.com/sixzjd/dsh-workbuddy-connect/main/screenshots/accounts.png) | [![Model selection, rates and credit balances](https://raw.githubusercontent.com/sixzjd/dsh-workbuddy-connect/main/screenshots/models.png)](https://raw.githubusercontent.com/sixzjd/dsh-workbuddy-connect/main/screenshots/models.png) |
| :---: | :---: |
| Account switching and daily check-in | Model selection, rates and credit balances |

## Models and credits

- **Model switches** — Search by name or ID and turn off models you rarely use. Models with similar names can have different IDs and rates.
- **Rates and promotions** — A rate of `x0.00` means the catalog currently lists the model as free. The list of free models changes with promotions; click **Refresh catalog** for the latest information. Check WorkBuddy for membership requirements.
- **Reasoning** — The picker follows the model catalog. Off appears when the model explicitly supports it. If you leave the level unset, the connector prefers the model’s declared default.
- **Context and images** — Enable the largest available context window for longer conversations. Image-capable models accept DSH attachments.
- **Credits and daily check-in** — The card shows remaining credits, usage and expiry dates by package. Enable daily check-in to claim rewards for saved accounts in that edition at the scheduled time (UTC+8). If DSH was closed, it tries to catch up when you reopen it later that day.

## Accounts and troubleshooting

While DSH is running, it periodically checks when the current and backup accounts' sessions need renewal. Do not copy sign-in files to another profile: the old token becomes invalid after rotation. The China and Global editions are managed separately.

**To remove one account, delete it from the account list.** Clear all removes every account saved for that edition.

| Symptom | What to try |
| --- | --- |
| Signed in but no models appear | Check the edition and model switches, then click **Refresh catalog**. If the card reports a registration failure, restart DSH and check the plugin version. |
| Catalog refresh failed | Keep using the existing list. Refresh again when the connection recovers to check current models and rates. |
| Session expired | The connector first refreshes the session and retries once. If that still fails, sign in again or import the latest desktop session. |
| Account restricted (`11140`) | Check your account in WorkBuddy and contact support if needed. |
| Model unavailable (`11102`) | If the connector's automatic retry still fails, refresh the catalog or choose another model. |

## Data directory layout

```text
<profile>/.dsh-workbuddy-connect/
├── .workbuddy-auth.json          # China credential ({version, region, auth{…}, account{…}})
├── .workbuddy-ai-auth.json       # international credential
├── .workbuddy-settings.json      # China settings (model toggles, context window)
├── .workbuddy-ai-settings.json   # international settings
├── .workbuddy-preferences.json   # Shared sidebar preference
└── state/
    ├── .workbuddy-catalog.json          # China catalog, saved per account
    ├── .workbuddy-ai-catalog.json       # international catalog
    ├── .workbuddy-app-version.json      # China App-version cache
    └── .workbuddy-ai-version.json       # international App-version cache
```

## Data and request flow

A local service listens on the loopback interface, translates DSH requests and streams replies back to the conversation. Messages, selected attachments and authentication details go to the WorkBuddy service for the chosen edition. DSH’s pi-ai adapter uses a temporary key for the local service.

The default data directory is `<profile>/.dsh-workbuddy-connect/`. Account files and credentials hold sign-in data. The `state/` directory caches catalogs and versions. Preferences and check-in records are stored separately. Set `DSH_WORKBUDDY_DATA_DIR` to use another directory. Remove credentials, account details and conversation content from bug reports.

## What the plugin can do

The [marketplace scan](https://awesome-dsh-plugin.com/p/sixzjd/dsh-workbuddy-connect/) lists capabilities found in code. Actual use depends on the features you enable. The catalog refreshes scan results separately from plugin releases. A scan does not certify safety.

| Capability | Purpose |
| --- | --- |
| Run commands | Desktop sign-in import may invoke the local WorkBuddy executable to access protected sign-in data. |
| Read files | Read accounts, settings and cached models, plus desktop sign-in files during import. |
| Write files | Save credentials, preferences, model catalogs and check-in history in the data directory. |
| Access the network | Contact the selected WorkBuddy service for sign-in, renewal, model lists, balances and check-ins. |
| Read environment variables | Resolve configuration such as the data directory, local port and desktop executable path. |
| Call model APIs | Send messages and selected attachments to the chosen WorkBuddy service and stream replies to DSH. |

## Feedback

Found a problem or have a feature suggestion? [Open an issue](https://github.com/sixzjd/dsh-workbuddy-connect/issues). Search existing issues first, and include the plugin version, DSH version, reproduction steps and redacted logs. Do not post credentials, account details or conversation content.

## Local development

The plugin uses native ESM and needs no build step. Run these commands from the source directory.

```sh
dsh plugin --profile desktop add "file:$PWD"
node test/smoke.mjs
node test/host.mjs "$DSH_ROOT"
node test/cards.mjs "$DSH_ROOT"
```

Set `DSH_ROOT` to the directory containing the host’s `node_modules` (with `@deepseek-ai/dsh-client-ui-slots`). Host tests use temporary accounts and simulated responses. Card tests need only DSH’s SlotCore and this plugin’s own client code, not other connector plugins. Reload the local package and restart DSH after changing host code or the manifest.

## Credits and licence

The upstream behaviour was measured against the live deployments and cross-checked against these open-source implementations:

- [masknull/dsh-workbuddy-connect](https://github.com/masknull/dsh-workbuddy-connect) (MIT) — the two-variant connector skeleton
- [dingminhua/dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy) (MIT) — the model identity and registry keys
- [corrinehu/dsh-workbuddy-connect](https://github.com/corrinehu/dsh-workbuddy-connect) (MIT) — the header values
- [ardeyouxipianyi/workbuddy2api-hub](https://github.com/ardeyouxipianyi/workbuddy2api-hub) — the upstream request shape and model catalogs

Released under the [MIT](https://github.com/sixzjd/dsh-workbuddy-connect/blob/main/LICENSE) licence. This repository is a community adapter with no affiliation to WorkBuddy, Tencent or DeepSeek.

Use your own account and follow WorkBuddy’s terms of service. Model availability, rates and promotions are set by each service.
