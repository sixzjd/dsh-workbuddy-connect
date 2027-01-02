# DSH WorkBuddy Connect

[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com) [![npm version](https://img.shields.io/npm/v/@sixzjd/dsh-workbuddy-connect)](https://www.npmjs.com/package/@sixzjd/dsh-workbuddy-connect) [![npm downloads](https://img.shields.io/npm/dt/@sixzjd/dsh-workbuddy-connect)](https://www.npmjs.com/package/@sixzjd/dsh-workbuddy-connect) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[English](https://github.com/sixzjd/dsh-workbuddy-connect/blob/main/README.en.md) | **简体中文**

[本项目](https://github.com/sixzjd/dsh-workbuddy-connect) 可使 [**DeepSeek Harness**](https://github.com/deepseek-ai/deepseek-harness)（DSH）接入 WorkBuddy 的模型，无需填写 API Key。支持自动签到功能，已适配 `0.4.0-rc.2` 版本。

国际版和国内版可以同时使用，各自保存账号、模型开关和签到设置。

| 版本 | DSH 中的服务商 ID | 站点 |
| --- | --- | --- |
| 国际版 | `workbuddy-global` | [workbuddy.ai](https://www.workbuddy.ai) |
| 国内版 | `workbuddy` | [workbuddy.cn](https://www.workbuddy.cn) |

## 安装

需要 DSH `0.2.0-rc.2` 或更高版本，以及 Node.js `^22.19.0` 或 `>=24.0.0`。

**npm 安装（推荐）**　安装后可在 DSH 桌面端检查更新。

```sh
dsh plugin --profile desktop add @sixzjd/dsh-workbuddy-connect
```

使用 Web 版时，把 `desktop` 换成 `web`。各个 profile 独立安装。

**插件市场安装**　在 [Awesome DSH Plugin](https://awesome-dsh-plugin.com/) 搜索 `sixzjd/dsh-workbuddy-connect`，也可以直接打开[插件详情页](https://awesome-dsh-plugin.com/p/sixzjd/dsh-workbuddy-connect/)。

## 登录

1. 完全退出并重新打开 DSH，进入 **设置 → WorkBuddy**，或在 **插件 → WorkBuddy连接器 → 设置** 打开配置。
2. 选择 **国际版** 或 **国内版**，点击 **登录 WorkBuddy**，在浏览器中完成授权。**从桌面 App 导入** 会尝试续期，可能使桌面端退出登录。
3. 模型目录刷新后，在会话的模型选择器里打开对应的 WorkBuddy 分组。

左侧栏默认显示 **WorkBuddy**，点击即可管理账号和模型。在 **插件 → WorkBuddy连接器 → 设置** 中关闭或重新打开 **左侧栏显示入口**。两个版本共用此开关。

界面会跟随 DSH 的语言设置即时切换中文或英文。插件页面的 WorkBuddy 详情会显示国际版和国内版的连接诊断。

## 设置预览

截图使用示例账号和模拟数据。可用模型、倍率和积分以当前账号为准。

| [![账号切换与自动签到](https://raw.githubusercontent.com/sixzjd/dsh-workbuddy-connect/main/screenshots/accounts.png)](https://raw.githubusercontent.com/sixzjd/dsh-workbuddy-connect/main/screenshots/accounts.png) | [![模型开关、倍率与积分余额](https://raw.githubusercontent.com/sixzjd/dsh-workbuddy-connect/main/screenshots/models.png)](https://raw.githubusercontent.com/sixzjd/dsh-workbuddy-connect/main/screenshots/models.png) |
| :---: | :---: |
| 账号切换与自动签到 | 模型开关、倍率与积分余额 |

## 选模型、查额度

- **模型开关**　按名称或 ID 搜索模型，关闭不常用的模型即可精简选择器。同名模型可能有不同的 ID 和倍率。
- **倍率与活动**　`x0.00` 表示当前目录显示免费。限免名单随活动变化，点击 **刷新目录** 查看最新信息。倍率、会员要求以 WorkBuddy 的说明为准。
- **思考档位**　可选档位由模型目录决定。支持关闭思考的模型才会显示“关闭”。未手动选择时，优先使用模型声明的默认档位。
- **上下文与图片**　长对话可以按需开启最大上下文窗口，具体容量取决于模型。支持图片的模型可直接使用 DSH 附件。
- **额度与签到**　卡片汇总剩余积分，并按资源包列出用量和有效期。开启自动签到后，插件按北京时间为该版本的各个账号签到。错过设定时间，当天再启动 DSH 会尝试补签。

## 管理账号

DSH 运行时会定期检查当前和备用账号的续期时间。请勿向其他配置复制登录文件，轮换后旧令牌会失效。国内版和国际版的账号分开管理。

**只想移除一个账号时，请使用账号列表中的删除操作。** “清除全部”会清除当前版本的所有已保存账号。

| 遇到的情况 | 建议操作 |
| --- | --- |
| 已登录，找不到模型 | 检查当前版本和模型开关，再点“刷新目录”。如果卡片提示注册失败，重启 DSH 并检查插件版本。 |
| 目录刷新失败 | 可以继续使用已有列表。网络恢复后重新刷新，确认模型和倍率。 |
| 登录已失效 | 插件会先自动续期并重试一次；仍然失败时，重新授权或从桌面 App 导入最新登录状态。 |
| 账号受限（`11140`） | 在 WorkBuddy 查看账号状态，必要时提交反馈。 |
| 模型暂不可用（`11102`） | 自动重试后仍不可用，可刷新目录或换一个模型。 |

## 数据目录结构

```text
<profile>/.dsh-workbuddy-connect/
├── .workbuddy-auth.json          # 国内版凭据（{version, region, auth{…}, account{…}}）
├── .workbuddy-ai-auth.json       # 国际版凭据
├── .workbuddy-settings.json      # 国内版设置（模型开关、上下文窗口）
├── .workbuddy-ai-settings.json   # 国际版设置
├── .workbuddy-preferences.json   # 国内版和国际版共用的侧栏设置
└── state/
    ├── .workbuddy-catalog.json          # 国内版按账号保存的模型目录
    ├── .workbuddy-ai-catalog.json       # 国际版
    ├── .workbuddy-app-version.json      # 国内版 App 版本缓存
    └── .workbuddy-ai-version.json       # 国际版 App 版本缓存
```

## 数据与工作原理

插件在本机启动仅监听回环地址的服务，负责把 DSH 的请求转换为 WorkBuddy 接受的格式，并将流式回复送回会话。对话内容、所选附件和认证信息会发送到对应版本的 WorkBuddy 服务。DSH 的 pi-ai 适配器只使用本地服务的临时密钥。

默认数据目录为 `<profile>/.dsh-workbuddy-connect/`。其中 `accounts/` 和凭据文件保存登录信息，`state/` 缓存模型目录和版本信息，设置与签到记录单独保存。可通过 `DSH_WORKBUDDY_DATA_DIR` 指定目录。反馈问题时请隐去凭据、账号和对话内容。

## 插件能力

[市场静态扫描](https://awesome-dsh-plugin.com/zh/p/sixzjd/dsh-workbuddy-connect/)列出代码可能使用的能力，实际操作取决于你启用的功能。扫描结果随市场目录更新，不代表安全认证。

| 能力 | 用途 |
| --- | --- |
| 执行命令 | 导入桌面登录状态时，可能调用本机 WorkBuddy 程序读取受保护的登录信息。 |
| 读取文件 | 读取已保存的账号、设置和模型缓存，导入时还会读取桌面端登录文件。 |
| 写入文件 | 在数据目录保存凭据、偏好设置、模型目录和签到记录。 |
| 联网访问 | 登录、续期、刷新模型、查询积分和签到时访问对应版本的 WorkBuddy 服务。 |
| 读取环境变量 | 获取数据目录、本地监听端口和桌面程序路径等配置。 |
| 调用模型接口 | 将对话和所选附件发送给所选版本的 WorkBuddy，并将回复传回 DSH。 |

## 问题反馈

遇到问题或有功能建议，欢迎[ 提交Issue ](https://github.com/sixzjd/dsh-workbuddy-connect/issues)。提交前建议先搜索已有 Issue，反馈时请附上插件版本、DSH 版本、复现步骤和脱敏后的日志；请勿公开凭据、账号或对话内容。

## 本地开发

插件使用原生 ESM，无需构建。以下命令在源码目录中运行。

```sh
dsh plugin --profile desktop add "file:$PWD"
node test/smoke.mjs
node test/host.mjs "$DSH_ROOT"
node test/cards.mjs "$DSH_ROOT"
```

`DSH_ROOT` 指向包含宿主 `node_modules` 的目录（其中有 `@deepseek-ai/dsh-client-ui-slots`）。宿主测试使用临时账号和模拟响应；卡片测试只依赖 DSH 的 SlotCore 和插件自己的客户端代码，不需要其他连接器插件。修改宿主代码或插件清单后，请重新加载本地包并重启 DSH。

## 出处与许可

上游行为来自对真实部署的实测，以及以下开源实现的交叉验证：

- [masknull/dsh-workbuddy-connect](https://github.com/masknull/dsh-workbuddy-connect)（MIT）——国内版 / 国际版双变体的连接器骨架
- [dingminhua/dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy)（MIT）——模型身份与注册表键的处理
- [corrinehu/dsh-workbuddy-connect](https://github.com/corrinehu/dsh-workbuddy-connect)（MIT）——请求头的取值
- [ardeyouxipianyi/workbuddy2api-hub](https://github.com/ardeyouxipianyi/workbuddy2api-hub)——上游请求形态与模型目录

本项目按 [MIT](https://github.com/sixzjd/dsh-workbuddy-connect/blob/main/LICENSE) 许可发布。本仓库与 WorkBuddy、腾讯、DeepSeek 官方均无关联，是社区适配器——非官方实现。

请使用自己的账号，并遵守 WorkBuddy 的服务条款。模型、活动和额度以对应服务的实际信息为准。
