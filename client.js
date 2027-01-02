window.__ModuleLoader__.load({
  id: "@sixzjd/dsh-workbuddy-connect",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;
    window.__WB_ERR__ = window.__WB_ERR__ || [];
    const note = (where, error) => {
      try {
        window.__WB_ERR__.push(where + ": " + String((error && error.stack) || error));
      } catch {}
    };

    /** Host routes (literal here and in the host half: the two bundles build independently). */
    const BASE = "/plugins/dsh-workbuddy-connect";
    const STATUS_PATH = `${BASE}/status`;
    const LOGIN_PATH = `${BASE}/login`;
    const MODELS_PATH = `${BASE}/models`;
    const AUTH_PATH = `${BASE}/auth`;
    const ACCOUNTS_PATH = `${BASE}/accounts`;
    const CHECKIN_PATH = `${BASE}/checkin`;
    const PREFERENCES_PATH = `${BASE}/preferences`;

    const zh = {
      usageTitle: "能力与数据使用",
      usageRows: [
        ["执行命令", "导入桌面登录状态时，可能调用本机 WorkBuddy 程序读取受保护的登录信息"],
        ["读取文件", "读取已保存的账号、设置和模型缓存，导入时还会读取桌面端登录文件"],
        ["写入文件", "在数据目录保存凭据、偏好设置、模型目录和签到记录"],
        ["联网访问", "登录、续期、刷新模型、查询积分和签到时访问对应版本的 WorkBuddy 服务"],
        ["读取环境变量", "获取数据目录、本地监听端口和桌面程序路径等配置"],
        ["调用模型接口", "将对话和所选附件发送给所选版本的 WorkBuddy，并将回复传回 DSH"],
      ],
      title: "WorkBuddy",
      subtitle: "接入 WorkBuddy 模型（国际版 / 国内版）。",
      showSidebar: "左侧栏显示入口",
      showSidebarHint: "关闭后仍可在「设置」中打开 WorkBuddy",
      sidebarSaveFailed: "设置保存失败，请重试",
      signIn: "登录 WorkBuddy",
      importDesktop: "从桌面 App 导入",
      signInHint: "点击后在新标签页打开 WorkBuddy 授权页，完成登录后回到这里。",
      waiting: "等待授权中…",
      slowLogin: "等待较久？如果授权页只显示一串 JSON，请点“打开授权页面”重新打开同一链接，或重新登录。",
      diagnostic: "诊断",
      polls: "次轮询",
      openLogin: "打开授权页面",
      signedIn: "已登录",
      signedOut: "未登录",
      nickname: "账号",
      expires: "访问令牌有效期",
      domain: "域",
      catalog: "模型目录",
      catalogLive: "实时列表",
      catalogSaved: "上次保存的列表",
      catalogFallback: "内置列表",
      catalogUpdated: "更新于",
      catalogError: "最近刷新失败：",
      refresh: "刷新目录",
      refreshing: "刷新中…",
      models: "模型开关",
      search: "搜索模型 / ID",
      enableAll: "全部开启",
      disableAll: "全部关闭",
      freeTag: "免费",
      paidTag: "需积分",
      modelCount: "个模型",
      accounts: "当前账号",
      removeCurrent: "删除当前",
      clearAll: "清除全部",
      cancelRemoval: "取消",
      confirmRemoval: "确认移除",
      removePrompt: (edition, name) => "从" + edition + "移除账号「" + name + "」？",
      clearPrompt: (edition, count) => "移除" + edition + "保存的全部 " + count + " 个账号？",
      accountChanged: "账号列表已更新，请重新选择。",
      checkIn: "每日签到",
      checkInOn: "自动签到",
      checkInHint: "每天自动为每个账号领取 Buddy 加油站积分",
      checkInTime: "签到时间（UTC+8）",
      checkInNow: "立即签到",
      checkInLogs: "签到日志",
      checkInClear: "清空日志",
      checkInEmpty: "还没有签到记录",
      checkInClaimed: (n) => `已领取 ${n} 积分`,
      checkInAlready: "今天已领取",
      checkInNoCampaign: "当前没有签到活动",
      checkInBefore: "活动窗口尚未开启",
      checkInError: "签到失败",
      removeAccount: "移除",
      accountExpired: "已过期",
      accountRevoked: "需重新登录",
      mismatch: "浏览器返回了其他账号，未改动已保存的账号。请重新发起登录，在隐私窗口打开授权链接并选择原账号。",
      accountActive: "当前",
      accountsCurrent: "当前账号",
      addAccount: "添加账号",
      addAccountHint: "添加新账号，当前帐号会被保留",
      accountSwitched: "已切换账号",
      accountRemoved: "已移除账号",
      removeConfirm: "移除这个账号？它的登录信息会从本机删除。",
      rateTag: "倍率",
      ctxTag: "上下文",
      imgTag: "图片",
      effortTag: "推理",
      maxWindow: "使用上游声明的最大上下文窗口",
      maxWindowHint: "关闭时按上游的默认窗口发送请求（300K），开启时按最大窗口（1M）",
      credits: "额度",
      creditsNone: "暂无额度信息",
      creditsRemain: "剩余",
      creditsRemaining: "剩余",
      creditsUnlimited: "不限",
      creditsEnd: "到期",
      creditsError: "额度读取失败：",
      identity: "客户端身份",
      errorLoad: "无法读取连接器状态",
      retry: "重试",
      failed: "操作失败",
      signedOutHint: "登录后才会出现模型分组。",
      issues: {
        directory: "服务商设置注册失败，已加载的模型仍可使用。",
        registration: "模型注册失败，请重启 DSH 并检查连接器版本。",
        loopback: "本地连接服务启动失败，请重启 DSH。",
        upstream: "最近一次模型请求失败，请查看对话中的错误提示。",
        credentials: "无法读取已保存的登录凭据，请重新登录。",
        restricted: "上游已限制这个账号，请查看账号状态。",
        session: "登录已失效，请重新登录这个账号。",
        catalog: "模型目录刷新失败，已保留上次的列表。",
        status: "暂时无法读取此区域的状态，请重试。",
      },
      diagTitle: "插件诊断",
      diagSubtitle: "查看国际版与国内版的连接器状态",
      diagRefresh: "刷新状态",
      diagLoading: "正在读取连接器状态…",
      diagVersion: "插件版本",
      diagStatus: "状态",
      diagReady: "就绪",
      diagNeedsAttention: "需注意",
      diagUnavailable: "不可用",
      diagIssue: "问题",
      diagNoIssue: "无",
      diagModels: "已启用模型",
      diagUnknown: "未知",
      diagSignedInAs: "已登录",
      sessionStale: "登录已失效，请重新登录这个账号，或切换到其他已保存的账号。",
      loginSuperseded: "账号已更改，本次登录结果未应用。",
      accountRestricted: "上游已限制这个账号（不是凭据问题，重新登录或重新导入都无效）。只有申诉才能解除：在 WorkBuddy 里提交反馈。",
      tabGlobal: "国际版",
      tabCN: "国内版",
    };
    const en = {
      usageTitle: "Capabilities and data use",
      usageRows: [
        ["Run commands", "Desktop sign-in import may invoke the local WorkBuddy executable to access protected sign-in data"],
        ["Read files", "Read accounts, settings and cached models, plus desktop sign-in files during import"],
        ["Write files", "Save credentials, preferences, model catalogs and check-in history in the data directory"],
        ["Access the network", "Contact the selected WorkBuddy service for sign-in, renewal, model lists, balances and check-ins"],
        ["Read environment variables", "Resolve configuration such as the data directory, local port and desktop executable path"],
        ["Call model APIs", "Send messages and selected attachments to the chosen WorkBuddy service and stream replies to DSH"],
      ],
      title: "WorkBuddy",
      subtitle: "WorkBuddy models (Global / CN) in DSH.",
      showSidebar: "Show WorkBuddy in the sidebar",
      showSidebarHint: "WorkBuddy stays available in Settings when hidden",
      sidebarSaveFailed: "Could not save the setting. Try again",
      signIn: "Sign in to WorkBuddy",
      importDesktop: "Import from desktop",
      signInHint: "Opens the WorkBuddy authorization page in a new tab; come back here when it is done.",
      waiting: "waiting for authorization…",
      slowLogin: "Taking a while? If the authorization page only shows raw JSON, open the same link again below or sign in again.",
      diagnostic: "Diagnostic",
      polls: "polls",
      openLogin: "Open the authorization page",
      signedIn: "Signed in",
      signedOut: "Signed out",
      nickname: "Account",
      expires: "Access token expires",
      domain: "Domain",
      catalog: "Model catalog",
      catalogLive: "live list",
      catalogSaved: "saved list",
      catalogFallback: "built-in list",
      catalogUpdated: "updated",
      catalogError: "last refresh failed: ",
      refresh: "Refresh catalog",
      refreshing: "Refreshing…",
      models: "Model toggles",
      search: "search models / id",
      enableAll: "Enable all",
      disableAll: "Disable all",
      freeTag: "free",
      paidTag: "uses credits",
      modelCount: "models",
      accounts: "Current account",
      removeCurrent: "Delete current",
      clearAll: "Clear all",
      cancelRemoval: "Cancel",
      confirmRemoval: "Remove",
      removePrompt: (edition, name) => "Remove “" + name + "” from the " + edition + " edition?",
      clearPrompt: (edition, count) => "Remove all saved accounts (" + count + ") from the " + edition + " edition?",
      accountChanged: "The account list changed. Please select again.",
      checkIn: "Daily check-in",
      checkInOn: "Auto check-in",
      checkInHint: "Automatically claim daily credits for each saved account",
      checkInTime: "Check-in time (UTC+8)",
      checkInNow: "Check in now",
      checkInLogs: "Check-in log",
      checkInClear: "Clear log",
      checkInEmpty: "No check-ins recorded yet",
      checkInClaimed: (n) => `Claimed ${n} credits`,
      checkInAlready: "Already claimed today",
      checkInNoCampaign: "No active campaign",
      checkInBefore: "Window not open yet",
      checkInError: "Check-in failed",
      removeAccount: "Remove",
      accountExpired: "expired",
      accountRevoked: "sign in again",
      mismatch: "The browser returned a different account. Nothing was changed. Start again and open the authorization link in a private window for the original account.",
      accountActive: "active",
      accountsCurrent: "Active account",
      addAccount: "Add account",
      addAccountHint: "Add another account; the current one is kept.",
      accountSwitched: "Account switched",
      accountRemoved: "Account removed",
      removeConfirm: "Remove this account? Its sign-in will be deleted from this machine.",
      rateTag: "rate",
      ctxTag: "ctx",
      imgTag: "image",
      effortTag: "reasoning",
      maxWindow: "Use the upstream's maximum context window",
      maxWindowHint: "Off sends the upstream's default window (300K); on sends the largest one (1M)",
      credits: "Quota",
      creditsNone: "No quota information yet",
      creditsRemain: "remaining",
      creditsRemaining: "remaining",
      creditsUnlimited: "unlimited",
      creditsEnd: "expires",
      creditsError: "Could not read the quota: ",
      identity: "client identity",
      errorLoad: "Cannot read connector status",
      retry: "Retry",
      failed: "Action failed",
      signedOutHint: "The model group appears after you sign in.",
      issues: {
        directory: "Provider settings could not be registered. Loaded models are still available.",
        registration: "Model registration failed. Restart DSH and check the connector version.",
        loopback: "The local connection failed to start. Restart DSH.",
        upstream: "The last model request failed. See the conversation for details.",
        credentials: "Could not read the saved sign-in. Sign in again.",
        restricted: "The upstream has restricted this account. Check its status.",
        session: "Your session has expired. Sign in again for this account.",
        catalog: "Catalog refresh failed. The previous list is still available.",
        status: "Could not read this region’s status. Try again.",
      },
      diagTitle: "Plugin diagnostics",
      diagSubtitle: "Check connector status for both editions",
      diagRefresh: "Refresh status",
      diagLoading: "Reading connector status…",
      diagVersion: "Plugin version",
      diagStatus: "Status",
      diagReady: "Ready",
      diagNeedsAttention: "Needs attention",
      diagUnavailable: "Unavailable",
      diagIssue: "Issue",
      diagNoIssue: "None",
      diagModels: "Enabled models",
      diagUnknown: "Unknown",
      diagSignedInAs: "Signed in",
      sessionStale: "Your session has expired. Sign in again for this account, or switch to another saved account.",
      loginSuperseded: "The account changed, so this login result was not applied.",
      accountRestricted: "The upstream has restricted this account — this is not a credential problem, so signing in or importing again will not help. Only an appeal lifts it: submit feedback in WorkBuddy.",
      tabGlobal: "Global",
      tabCN: "China",
    };
    /**
     * The active DSH locale, not the browser's language. `apply` replaces this
     * when the locale service activates and on every switch; components
     * subscribe through `useLocaleRevision` so text changes without a reload.
     */
    let L = en
    let localeRevision = 0
    const localeListeners = new Set()

    const localeLanguage = (value) => {
      const active = typeof value === "string" ? value : value?.active
      return /^zh(?:-|$)/i.test(active || "") ? "zh" : "en"
    }

    const setLocale = (value) => {
      const next = localeLanguage(value) === "zh" ? zh : en
      if (next === L) return
      L = next
      localeRevision += 1
      for (const listener of [...localeListeners]) {
        try { listener() } catch {}
      }
    }

    const subscribeLocale = (listener) => {
      localeListeners.add(listener)
      return () => { localeListeners.delete(listener) }
    }

    const useLocale = () => React.useSyncExternalStore(
      subscribeLocale,
      () => localeRevision,
      () => localeRevision,
    )
    const useLocaleRevision = useLocale

    const css = `
      .wb-card{border:.5px solid var(--dsw-alias-border-l2,#dedee3);border-radius:var(--dsw-radius-panel,12px);background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden}
      .wb-head{display:flex;align-items:center;gap:10px;width:100%;padding:14px 16px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
      .wb-head:hover{background:var(--dsw-alias-interactive-bg-hover,#f1f1f3)}
      .wb-title{font-size:14px;font-weight:600}
      .wb-sub{color:var(--dsw-alias-label-secondary,#74747c);font-size:12px;margin-top:2px}
      .wb-chev{margin-left:auto;color:var(--dsw-alias-label-tertiary,#9a9aa3);transition:transform .15s}
      .wb-chev.wb-open{transform:rotate(90deg)}
      .wb-tabs{display:flex;gap:4px;padding:3px;border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-2,#f1f1f3);width:fit-content}
      .wb-tab{display:flex;align-items:center;gap:6px;height:28px;padding:0 12px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#74747c);font:inherit;font-size:13px;cursor:pointer}
      .wb-tab:hover{color:var(--dsw-alias-label-primary,#25252a)}
      .wb-tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#25252a);box-shadow:0 .5px 2px rgba(0,0,0,.08)}
      .wb-dot{width:7px;height:7px;border-radius:99px;background:var(--dsw-alias-label-tertiary,#9a9aa3);flex:none}
      .wb-dot.wb-dot-on{background:var(--dsw-alias-state-success-primary,#2f9e44)}
      .wb-dot.wb-dot-load{background:var(--dsw-alias-state-warn-primary,#d98416)}
      .wb-body{padding:2px 16px 16px;display:flex;flex-direction:column;gap:14px}
      .wb-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      /* The account toolbar has to stay on ONE line: with flex-wrap the three
         actions slid onto a second line under the dropdown, so the row read as
         two unrelated groups. */
      .wb-row.wb-row-nowrap{flex-wrap:nowrap;min-width:0}
      .wb-row-nowrap .wb-account-label{flex:none}
      .wb-row-nowrap .wb-dd{flex:0 1 auto;min-width:120px;max-width:280px}
      .wb-row-nowrap .wb-row-actions{flex:none;white-space:nowrap}
      .wb-row-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-left:auto}
      .wb-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#74747c)}
      .wb-badge{font-size:11px;padding:2px 8px;border-radius:99px;border:.5px solid var(--dsw-alias-border-l2,#dedee3);color:var(--dsw-alias-label-secondary,#74747c);white-space:nowrap}
      .wb-badge.wb-good{color:var(--dsw-alias-state-business-primary,#4176e6);border-color:currentColor}
      .wb-badge.wb-free{color:var(--dsw-alias-state-success-primary,#2f9e44);border-color:currentColor}
      /* An upstream-declared label (limit-time free, night discount) is
         information, so it stays quiet rather than warning-coloured. */
      .wb-badge.wb-upstream{color:var(--dsw-alias-state-business-primary,#4176e6);border-color:currentColor}
      .wb-input,.wb-button{height:30px;padding:0 10px;color:var(--dsw-alias-label-primary,#25252a);background:var(--dsw-alias-bg-layer-1,#fff);border:.5px solid var(--dsw-alias-border-l4,#d4d6db);border-radius:var(--dsw-radius-md,8px);font:inherit;font-size:13px}
      .wb-input{flex:1;min-width:160px}
      .wb-button{cursor:pointer;white-space:nowrap}
      .wb-button:hover{background:var(--dsw-alias-interactive-bg-hover,#f1f1f3)}
      .wb-button:disabled{opacity:.5;cursor:default}
      .wb-button.wb-primary{background:var(--dsw-alias-state-business-primary,#4176e6);border-color:transparent;color:#fff}
      .wb-button.wb-primary:hover{filter:brightness(1.05)}
      .wb-note{font-size:11px;color:var(--dsw-alias-label-tertiary,#9a9aa3);line-height:1.5}
      .wb-error{font-size:12px;color:var(--dsw-alias-state-error-primary,#bd4747)}
      .wb-models{display:flex;flex-direction:column;gap:2px;max-height:280px;overflow:auto;border:.5px solid var(--dsw-alias-border-l2,#dedee3);border-radius:var(--dsw-radius-md,8px);padding:6px}
      .wb-model{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;font-size:13px;flex-wrap:nowrap;min-width:0}
      .wb-model:hover{background:var(--dsw-alias-interactive-bg-hover,#f1f1f3)}
      .wb-model input{accent-color:var(--dsw-alias-state-business-primary,#4176e6);flex:none}
      .wb-model-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .wb-model-id{flex:0 1 auto;min-width:0;max-width:38%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#9a9aa3);font-size:11px}
      .wb-model .wb-badge{flex:none}
      /* Settings-row shape, matching the DSH settings page (and the usage
         dashboard plugin): title + description on the left, one control right. */
      .wb-account-block{margin-top:2px}
      .wb-checkin{margin-top:6px;border-top:.5px solid var(--dsw-alias-border-l2,#dedee3);padding-top:4px}
      .wb-checkin-logs{max-height:180px;overflow-y:auto;container-type:inline-size;min-width:0}
      .wb-checkin-entry+.wb-checkin-entry{border-top:.5px solid var(--dsw-alias-border-l2,#dedee3)}
      .wb-checkin-log{display:grid;grid-template-columns:132px minmax(0,1fr) auto;align-items:center;gap:4px 10px;padding:6px 4px;line-height:18px}
      .wb-checkin-log time{white-space:nowrap;font-variant-numeric:tabular-nums}
      .wb-checkin-log .wb-account-name{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .wb-checkin-log .wb-badge{justify-self:end;line-height:16px}
      .wb-checkin-entry summary{cursor:pointer;list-style:none}
      .wb-checkin-entry summary::-webkit-details-marker{display:none}
      .wb-checkin-entry summary .wb-badge{color:var(--dsw-alias-state-error-primary,#bd4747)}
      .wb-checkin-entry summary .wb-badge:after{content:"";display:inline-block;width:5px;height:5px;margin:0 1px 3px 7px;border:solid currentColor;border-width:0 1px 1px 0;transform:rotate(45deg)}
      .wb-checkin-entry[open] summary .wb-badge:after{transform:rotate(225deg);margin-bottom:0}
      .wb-checkin-detail{padding:0 4px 8px;overflow-wrap:anywhere;white-space:pre-wrap;user-select:text}
      @container (max-width:365px){
        .wb-checkin-log{grid-template-columns:minmax(0,1fr) auto;row-gap:0}
        .wb-checkin-log time{grid-column:1/-1}
      }
      .wb-account-label{display:flex;align-items:center;gap:6px}
      .wb-config-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,#dedee3)}
      .wb-config-label{display:flex;flex-direction:column;gap:2px;min-width:0}
      .wb-config-title{font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary,#25252a)}
      .wb-config-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#74747c)}
      .wb-config-control{display:flex;align-items:center;gap:8px;flex:none}
      .wb-config-value{font-size:13px;color:var(--dsw-alias-label-primary,#25252a);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      /* Same dropdown as the DSH usage dashboard: a settings-style trigger and a
         themed panel, rather than the OS-native menu a <select> produces. */
      .wb-dd{position:relative;min-width:0;max-width:100%}
      .wb-dd-trigger{box-sizing:border-box;display:flex;align-items:center;gap:8px;height:32px;padding:0 12px;border:none;border-radius:var(--dsw-radius-md,8px);background-color:var(--dsw-alias-bg-module-platform,#f5f6f7);color:var(--dsw-alias-label-primary,#25252a);font:inherit;font-size:13px;line-height:20px;cursor:pointer;max-width:100%;transition:background-color .15s ease}
      .wb-dd-trigger:hover{background-color:var(--dsw-alias-interactive-bg-hover,#f1f1f3)}
      .wb-dd-trigger:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}
      .wb-dd-trigger[disabled]{color:var(--dsw-alias-label-tertiary,#9a9aa3);cursor:default}
      .wb-dd-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .wb-dd-caret{margin-left:auto;flex:none;color:var(--dsw-alias-label-secondary,#74747c);transition:transform .15s ease}
      .wb-dd-open .wb-dd-caret{transform:rotate(180deg)}
      .wb-dd-panel{position:absolute;z-index:40;top:calc(100% + 6px);left:0;min-width:100%;max-height:320px;overflow-y:auto;padding:6px;border-radius:var(--dsw-radius-panel,12px);background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 8px 24px rgba(0,0,0,.14);border:.5px solid var(--dsw-alias-border-l2,#dedee3)}
      .wb-dd-option{display:flex;align-items:center;gap:12px;padding:9px 12px;border-radius:var(--dsw-radius-sm,6px);color:var(--dsw-alias-label-primary,#25252a);font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap}
      .wb-dd-option-label{min-width:0;overflow:hidden;text-overflow:ellipsis}
      .wb-dd-active{background:var(--dsw-alias-interactive-bg-hover,#f1f1f3)}
      .wb-dd-selected{font-weight:500}
      .wb-dd-check{margin-left:auto;flex:none;color:var(--dsw-alias-label-primary,#25252a)}
      /* Danger actions share the ordinary button's shape (border, radius,
         background) and only change the colour, so the card reads as one set
         of controls rather than a mix of buttons and bare links. */
      .wb-confirm{width:min(360px,85vw);box-sizing:border-box;border:0;border-radius:14px;padding:20px;color:var(--dsw-alias-label-primary,#25252a);background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 12px 44px #0002}
      .wb-confirm::backdrop{background:rgba(15,22,35,.35)}
      .wb-confirm p{margin:0 0 18px;font-size:14px;line-height:1.6;overflow-wrap:anywhere}
      .wb-confirm footer{display:flex;justify-content:flex-end;gap:8px}
      .wb-button.wb-danger{color:var(--dsw-alias-state-error-primary,#d94a4a);border-color:currentColor}
      .wb-button.wb-danger:hover{background:var(--dsw-alias-interactive-bg-hover,#f1f1f3)}
      .wb-quota{display:flex;flex-direction:column;gap:6px}
      .wb-quota-row{display:flex;align-items:center;gap:8px;font-size:12px}
      .wb-bar{flex:1;height:6px;border-radius:99px;background:var(--dsw-alias-border-l2,#dedee3);overflow:hidden}
      .wb-bar span{display:block;height:100%;background:var(--dsw-alias-state-business-primary,#4176e6)}
      .wb-check{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary,#74747c);cursor:pointer}
      .wb-check input{accent-color:var(--dsw-alias-state-business-primary,#4176e6)}
      .wb-link{color:var(--dsw-alias-state-business-primary,#4176e6);text-decoration:none;cursor:pointer}
      .wb-settings{min-width:0}
      .wb-sidebar-setting{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 16px;margin-bottom:12px}
      .wb-switch{position:relative;flex:none;width:36px;height:20px;padding:0;border:0;border-radius:999px;corner-shape:round;background:var(--dsw-alias-label-tertiary,#999ba4);cursor:pointer;transition:background .15s}
      .wb-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;background:white;border-radius:50%;corner-shape:round;box-shadow:0 1px 3px #0002;transition:transform .15s}
      .wb-switch[aria-checked=true]{background:var(--dsw-alias-label-primary,#131316)}
      .wb-switch[aria-checked=true]::after{background:var(--dsw-alias-bg-layer-1,#fff);transform:translateX(16px)}
      .wb-switch:disabled{opacity:.55;cursor:default}
      .wb-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:3px}
      .wb-panel{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--dsw-alias-label-primary,inherit)}
      .wb-panel-top{flex:none;height:var(--dsh-frame-top-clearance,48px)}
      .wb-panel-inner{flex:1;min-height:0;overflow:auto;padding:0 clamp(16px,5%,64px) 32px}
      .wb-panel-inner>h1,.wb-panel-inner>.wb-card{max-width:840px;margin:0 auto}
      .wb-panel-inner>h1{font-size:24px;line-height:32px;margin-bottom:20px}
      .wb-panel-inner .wb-body{padding-top:16px}
      .wb-diag{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:.5px solid var(--dsw-alias-border-l2,#dedee3);border-radius:var(--dsw-radius-panel,12px);background:var(--dsw-alias-bg-layer-1,#fff)}
      .wb-usage{border-top:.5px solid var(--dsw-alias-border-l2,#dedee3);padding-top:10px}
      .wb-usage summary{cursor:pointer;font-size:13px;font-weight:500}
      .wb-usage dl{display:grid;grid-template-columns:minmax(0,30%) 1fr;gap:8px 12px;font-size:12px;line-height:1.6;overflow-wrap:anywhere;margin:12px 0 0}
      .wb-usage dd{margin:0;color:var(--dsw-alias-label-secondary,#64646c)}
      .wb-diag-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
      .wb-diag-head .wb-config-title,.wb-diag-head .wb-config-desc{margin:0}
      .wb-diag-list{display:flex;flex-direction:column;gap:8px}
      .wb-diag-row{display:flex;flex-direction:column;gap:4px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l2,#dedee3)}
      .wb-diag-name{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .wb-diag-name .wb-config-title{font-size:13px}
      .wb-diag-name .wb-badge.wb-error{color:var(--dsw-alias-state-error-primary,#bd4747);border-color:currentColor}
      .wb-diag-detail{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#74747c);overflow-wrap:anywhere}
      @media(prefers-reduced-motion:reduce){.wb-chev,.wb-switch,.wb-switch::after{transition:none}}
    `;

    const timeText = (ms) => {
      if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return ""
      const d = new Date(ms)
      return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
    }

    /** 200,000 tokens reads as 200K, 1,048,576 as 1M — never 195K or 1024K. */
    const ctxText = (n) => {
      if (!Number.isFinite(n) || n <= 0) return ""
      if (n >= 1e6) return `${Math.round(n / 1e5) / 10}M`
      return `${Math.round(n / 1e3)}K`
    }

    /**
     * Time choices for the check-in dropdown. Every half hour from 10:00 to
     * 23:30, plus 00:00–09:30 for people who prefer a late-night claim; the
     * upstream window opens at 10:00 UTC+8 so earlier slots simply re-attempt
     * the previous window, which is harmless (the endpoint is idempotent).
     */
    const checkInTimeOptions = () => {
      const out = []
      for (let minute = 0; minute < 1440; minute += 30) {
        out.push({
          value: String(minute),
          label: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
        })
      }
      return out
    }
    /** One log row's short result label. */
    const checkInStatusText = (log) => {
      if (log.status === "claimed") return L.checkInClaimed(log.amount ?? 100)
      if (log.status === "already-claimed") return L.checkInAlready
      if (log.status === "no-campaign") return L.checkInNoCampaign
      if (log.status === "before-window") return L.checkInBefore
      return /12153|refresh token revoked|sign.in was revoked|invalid_grant|session_expired/i.test(log.message ?? "")
        ? L.accountRevoked : L.checkInError
    }
    const checkInRow = (log) => {
      const name = log.account?.nickname || log.account?.uidShort || "—"
      const failed = log.status === "error" && !!log.message
      const stamp = new Date(log.timestamp).toLocaleString("zh-CN", {
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
        minute: "2-digit", second: "2-digit", hour12: false,
      })
      const line = h(failed ? "summary" : "div", { className: "wb-checkin-log" },
        h("time", { className: "wb-note" }, stamp),
        h("span", { className: "wb-account-name", title: name }, name),
        h("span", { className: `wb-badge${log.status === "claimed" ? " wb-free" : ""}` }, checkInStatusText(log)))
      return h(failed ? "details" : "div", { key: log.id, className: "wb-checkin-entry" }, line,
        failed ? h("div", { className: "wb-note wb-checkin-detail" }, log.message) : null)
    }

    const isStatus = (value) => typeof value === "object" && value !== null && !Array.isArray(value) && value.status === "ok"

    /**
     * A dropdown shaped exactly like the DSH settings' own select and the usage
     * dashboard's picker: a trigger on the module-platform background, a panel
     * with a check on the selected row. The native <select> rendered the OS menu
     * shown in the screenshot, which does not belong to this theme; keeping the
     * same markup and --dsw-* tokens makes the account switcher read as part of
     * the settings page rather than an embedded widget.
     */
    function Dropdown({ label, value, options, onChange, disabled }) {
      const [open, setOpen] = React.useState(false)
      const [active, setActive] = React.useState(-1)
      const rootRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      const listRef = React.useRef(null)
      const listId = React.useMemo(() => "wb-dd-" + Math.random().toString(36).slice(2, 9), [])
      const current = options.find((option) => option.value === value)
      const choose = (index) => {
        const option = options[index]
        if (option !== undefined) onChange(option.value)
        setOpen(false)
        setActive(-1)
        triggerRef.current?.focus?.()
      }
      const onKeyDown = (event) => {
        if (event.key === "Escape") { setOpen(false); return }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault()
          if (!open) { setOpen(true); setActive(Math.max(0, options.findIndex((o) => o.value === value))); return }
          const delta = event.key === "ArrowDown" ? 1 : -1
          setActive((i) => (i + delta + options.length) % options.length)
          return
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          if (open) choose(active);
          else setOpen(true)
        }
      }
      React.useEffect(() => {
        if (!open) return
        const onPointerDown = (event) => {
          if (!rootRef.current?.contains?.(event.target)) setOpen(false)
        }
        document.addEventListener("pointerdown", onPointerDown)
        return () => document.removeEventListener("pointerdown", onPointerDown)
      }, [open])
      React.useEffect(() => {
        if (!open || active < 0 || listRef.current === null) return
        listRef.current.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" })
      }, [open, active])

      return h("div", { className: "wb-dd", ref: rootRef },
        h("button", {
          type: "button",
          className: `wb-dd-trigger${open ? " wb-dd-open" : ""}`,
          ref: triggerRef,
          disabled: disabled === true,
          "aria-label": label,
          "aria-haspopup": "listbox",
          "aria-expanded": open,
          onClick: () => setOpen((v) => !v),
          onKeyDown,
        },
          h("span", { className: "wb-dd-value" }, current?.label ?? ""),
          h("svg", { className: "wb-dd-caret", width: 12, height: 12, viewBox: "0 0 12 12", fill: "none", "aria-hidden": "true", focusable: "false" },
            h("path", { d: "M3 4.5L6 7.5L9 4.5", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" }))),
        open ? h("div", { className: "wb-dd-panel", role: "listbox", ref: listRef, "aria-label": label, "aria-activedescendant": active >= 0 ? `${listId}-${active}` : undefined },
          options.map((option, index) => h("div", {
            key: option.value,
            "data-index": index,
            id: `${listId}-${index}`,
            role: "option",
            "aria-selected": option.value === value,
            className: `wb-dd-option${option.value === value ? " wb-dd-selected" : ""}${index === active ? " wb-dd-active" : ""}`,
            onPointerEnter: () => setActive(index),
            onClick: () => choose(index),
          },
            h("span", { className: "wb-dd-option-label" }, option.label),
            option.value === value
              ? h("svg", { className: "wb-dd-check", width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", focusable: "false" },
                  h("path", { d: "M3.5 8.5L6.5 11.5L12.5 4.5", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" }))
              : null))) : null);
    }

    /** One row of the model list: the toggle, the name, the id, and its badges. */
    function modelRow(m, rowOptions) {
      const { busy, setModelEnabled } = rowOptions
      return h("label", { key: m.id, className: "wb-model" },
        h("input", {
          type: "checkbox",
          checked: m.enabled !== false,
          disabled: busy,
          onChange: (e) => {
            // The toggle names ONE model and its new state; it never sends a
            // list derived from a snapshot of the page. A snapshot is stale
            // the moment the catalog refreshes, and a complement computed from
            // a stale one can disable every model but the one clicked.
            void setModelEnabled(m.id, e.target.checked)
          },
        }),
        h("span", { className: "wb-model-name", title: m.name }, m.name),
        h("span", { className: "wb-model-id", title: m.id }, m.id),
        // The upstream's own labels (限时免费 / 夜间折扣 / any future 订阅优先)
        // are rendered verbatim. That is the whole point: the plugin shows what
        // the upstream declares rather than guessing at a tier — the same rule
        // the reasoning levels follow.
        //
        // Our own "free" badge is therefore only a fallback: when the upstream
        // already says why the row is free, repeating it in our own words puts
        // two labels on one line saying the same thing.
        m.free && !(Array.isArray(m.badges) && m.badges.length > 0)
          ? h("span", { className: "wb-badge wb-free" }, L.freeTag)
          : null,
        ...(Array.isArray(m.badges) ? m.badges.map((b) => h("span", { key: "b-" + b, className: "wb-badge wb-upstream" }, b)) : []),
        m.rate ? h("span", { className: "wb-badge" }, `${L.rateTag} ${m.rate}`) : null,
        m.rateUnknown ? h("span", { className: "wb-badge" }, "—") : null,
        m.contextWindow ? h("span", { className: "wb-badge" }, `${L.ctxTag} ${ctxText(m.contextWindow)}`) : null)
    }

    /**
     * One variant's section: sign-in, catalog, model toggles, quota.
     *
     * The status document carries both variants and belongs to the card
     * shell, so switching tabs never refetches and never loses the other
     * variant's data.
     */
    function VariantSection(props) {
      const { provider, status, load, loading } = props
      useLocaleRevision()
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const [query, setQuery] = React.useState("")
      const [login, setLogin] = React.useState(null)
      const [slow, setSlow] = React.useState(false)
      const [loginInfo, setLoginInfo] = React.useState(null)
      const mounted = React.useRef(true)
      React.useEffect(() => {
        mounted.current = true
        return () => { mounted.current = false }
      }, [])

      const variant = status?.variants?.[provider]

      const post = React.useCallback(async (path, body, key) => {
        setBusy(true)
        setNotice(null)
        try {
          const res = await fetch(path, {
            method: "POST",
            headers: { "content-type": "application/json", "x-dsh-workbuddy-connect-key": key ?? "" },
            body: JSON.stringify(body),
          })
          if (!res.ok) throw new Error(String(res.status))
          await load()
          return true
        } catch {
          setNotice(L.failed)
          return false
        } finally {
          setBusy(false)
        }
      }, [load])

      /** Begin the device-authorization flow and start polling for its outcome. */
      const beginLogin = React.useCallback(async (expectedHash) => {
        setBusy(true)
        setNotice(null)
        try {
          const res = await fetch(LOGIN_PATH, {
            method: "POST",
            headers: { "content-type": "application/json", "x-dsh-workbuddy-connect-key": status?.loginKey ?? "" },
            body: JSON.stringify({ action: "begin", provider, expectedHash }),
          })
          if (!res.ok) throw new Error(String(res.status))
          const doc = await res.json()
          if (!mounted.current) return
          if (doc?.status === "pending" && doc.authUrl) {
            setLogin({ url: doc.authUrl, state: doc.state })
            setSlow(false)
            setLoginInfo(null)
            // Open the authorization page straight away. The link below stays
            // in the card as a fallback: a browser may block window.open from
            // an async callback, and the human should still be able to finish.
            try {
              window.open(doc.authUrl, "_blank", "noopener,noreferrer")
            } catch {
              // A blocked popup is not a failed login — the link remains.
            }
          }
          else setNotice(doc?.error ?? L.failed)
        } catch {
          if (mounted.current) setNotice(L.failed)
        } finally {
          if (mounted.current) setBusy(false)
        }
      }, [provider, status])

      /** Adopt the session the WorkBuddy desktop app is already signed in to. */
      const importDesktop = React.useCallback(async () => {
        setBusy(true)
        setNotice(null)
        try {
          const res = await fetch(AUTH_PATH, {
            method: "POST",
            headers: { "content-type": "application/json", "x-dsh-workbuddy-connect-key": status?.authKey ?? "" },
            body: JSON.stringify({ action: "import-desktop", provider }),
          })
          if (!res.ok) throw new Error(String(res.status))
          const doc = await res.json()
          if (!mounted.current) return
          if (doc?.ok === true) await load()
          else setNotice(doc?.error ?? L.failed)
        } catch {
          if (mounted.current) setNotice(L.failed)
        } finally {
          if (mounted.current) setBusy(false)
        }
      }, [provider, status, load])

      /** Poll the pending attempt until the human finishes in the browser. */
      React.useEffect(() => {
        if (!login) return undefined
        let cancelled = false
        let pollInFlight = false
        const slowTimer = setTimeout(() => { if (!cancelled && mounted.current) setSlow(true) }, 20_000)
        const timer = setInterval(async () => {
          // A slow poll must not overlap the next tick: one state, one request.
          if (pollInFlight) return
          pollInFlight = true
          try {
            const res = await fetch(LOGIN_PATH, {
              method: "POST",
              headers: { "content-type": "application/json", "x-dsh-workbuddy-connect-key": status?.loginKey ?? "" },
              body: JSON.stringify({ action: "poll", provider, state: login.state }),
            })
            if (!res.ok) throw new Error(String(res.status))
            const doc = await res.json()
            if (cancelled || !mounted.current) return
            if (doc?.diagnostic) setLoginInfo(doc.diagnostic)
            if (doc?.status === "complete") {
              setLogin(null)
              await load()
            } else if (doc?.status === "superseded") {
              setLogin(null)
              setNotice(L.loginSuperseded)
            } else if (doc?.status === "error") {
              setLogin(null)
              setNotice(doc.error === "account_mismatch" ? L.mismatch : doc.error ?? L.failed)
            }
          } catch {
            // A transient poll failure is not a failed login: keep polling.
          } finally {
            pollInFlight = false
          }
        }, 2500)
        return () => { cancelled = true; clearTimeout(slowTimer); clearInterval(timer) }
      }, [login, provider, status, load])

      const auth = variant?.auth
      const catalog = variant?.catalog
      const models = Array.isArray(catalog?.models) ? catalog.models : []
      const shown = query.trim() === "" ? models : models.filter((m) => `${m.name} ${m.id}`.toLowerCase().includes(query.trim().toLowerCase()))
      // Both mutations name what they change, never a list derived from the
      // page: the server owns the catalog and computes the rest.
      const setModelEnabled = (model, enabled) => post(MODELS_PATH, { action: "set-model", provider, model, enabled }, status?.modelsKey)
      const setAllEnabled = (enabled) => post(MODELS_PATH, { action: "set-all", provider, enabled }, status?.modelsKey)
      // Guarded: an older host does not send this field at all, and the card must
      // keep working against one. Declared before the handlers below, which read it.
      const accounts = Array.isArray(variant?.accounts) ? variant.accounts : []
      const checkIn = variant?.checkIn
      const setCheckIn = (patch) => post(CHECKIN_PATH, { action: "set", provider, ...patch }, status?.checkInKey)
      /** Make a stored account active. The server refreshes catalog and credits. */
      const switchAccount = (hash) => post(ACCOUNTS_PATH, { action: "activate", provider, hash }, status?.accountsKey)
      /** Forget one account. Removing the active one promotes another server-side. */
      const removeAccount = (hash) => post(ACCOUNTS_PATH, { action: "remove", provider, hash }, status?.accountsKey)
      const clearAccounts = () => post(ACCOUNTS_PATH, { action: "clear", provider }, status?.accountsKey)
      const current = accounts.find(a => a.active) ?? accounts[0]
      const edition = provider === "workbuddy-global" ? L.tabGlobal : L.tabCN
      const [removal, setRemoval] = React.useState(null)
      const dialog = React.useRef(null)
      const accountSet = JSON.stringify(accounts.map(a => a.hash).sort())
      const removeCurrent = () => setRemoval({ hash: current.hash, name: current.nickname || current.uidShort || L.accounts })
      const changed = removal && (removal.all ? removal.accountSet !== accountSet : current?.hash !== removal.hash)
      React.useEffect(() => {
        if (removal && dialog.current && !dialog.current.open) dialog.current.showModal()
      }, [removal])
      const confirmRemoval = () => {
        if (!removal || changed || busy) return
        setRemoval(null)
        void (removal.all ? clearAccounts() : removeAccount(removal.hash))
      }
      const credits = variant?.credits
      const creditAccounts = Array.isArray(credits?.accounts) ? credits.accounts : []
      // The remaining allowance, not the plan's capacity: the rows above already
      // show `remain / size` per package, so this line answers "how much is left
      // in total" — the number a user checks before a long session.
      const creditRemaining = credits?.total ?? creditAccounts.reduce((sum, a) => sum + (Number(a.remain) || 0), 0)

      if (variant?.issue === "status") return h("div", { className: "wb-error" }, L.issues.status,
        h("button", { type: "button", className: "wb-button", onClick: () => void load() }, L.retry))
      return h(React.Fragment, null,
        h("div", null,
          removal ? h("dialog", {
            ref: dialog, className: "wb-confirm", "aria-label": removal.all ? L.clearAll : L.removeCurrent,
            onCancel: () => setRemoval(null),
          },
            h("p", null, changed ? L.accountChanged : removal.all ? L.clearPrompt(edition, accounts.length) : L.removePrompt(edition, removal.name)),
            h("footer", null,
              h("button", { type: "button", className: "wb-button", onClick: () => setRemoval(null) }, L.cancelRemoval),
              h("button", { type: "button", className: "wb-button wb-danger", disabled: busy || changed, onClick: confirmRemoval }, L.confirmRemoval))) : null,
          L.issues[variant?.issue] ? h("div", { className: "wb-error" }, L.issues[variant.issue]) : null,
          h("div", { className: "wb-row" },
            h("span", { className: "wb-label" }, auth?.sessionStale ? L.accountRevoked : auth?.state === "signed-in" ? L.signedIn : L.signedOut),
            auth?.state === "signed-in"
              ? h("span", { className: auth?.sessionStale ? "wb-badge" : "wb-badge wb-good" }, auth.nickname ?? variant?.appName)
              : null,
            h("div", { className: "wb-row-actions" },
              auth?.state === "signed-in"
                ? h(React.Fragment, null,
                    // The desktop app can rotate its session behind the plugin's
                    // back, so this stays reachable while signed in.
                    variant?.desktopAvailable === true
                      ? h("button", { type: "button", className: "wb-button", disabled: busy, onClick: () => void importDesktop() }, L.importDesktop)
                      : null)
                : h(React.Fragment, null,
                    h("button", { type: "button", className: "wb-button wb-primary", disabled: busy, onClick: () => void beginLogin() }, L.signIn),
                    variant?.desktopAvailable === true
                      ? h("button", { type: "button", className: "wb-button", disabled: busy, onClick: () => void importDesktop() }, L.importDesktop)
                      : null))),
          auth?.state === "signed-in" && !auth?.sessionStale ? h("div", { className: "wb-note", style: { marginTop: 4 } },
            [auth.domain ? `${L.domain}: ${auth.domain}` : null, (auth.expiresAtMs ?? auth.expiresAt) ? ` · ${L.expires}: ${timeText(auth.expiresAtMs ?? auth.expiresAt)}` : null].filter(Boolean).join("")) : null,
          // The account area.
          //
          // Shaped after the DSH settings rows the usage dashboard uses: a title,
          // a description, and one control — because that is where this card
          // lives and a row that does not match its neighbours reads as an
          // embedded widget rather than part of the page.
          //
          // The switcher is a select, not a list of buttons: with two accounts a
          // list is noisy, and with five it is unusable. "Add account" is always
          // available, including while signed in — that is the only way a second
          // account can ever get in here, and hiding it while signed in was the
          // reason there was no way to add one at all.
          // Account toolbar, in the same shape Qoder uses for its PATs: a
          // labelled dropdown naming the active account, then add / delete
          // current / clear all. The token is an account credential here rather
          // than a PAT, but the management operations are the same four.
          // Both editions render this identical block — only the realm's account
          // list behind it differs.
          h("div", { className: "wb-account-block" },
            h("div", { className: "wb-row wb-row-nowrap" },
              h("span", { className: "wb-label wb-account-label" },
                h("span", { className: auth?.sessionStale ? "wb-dot" : "wb-dot wb-dot-on", "aria-hidden": "true" }),
                L.accounts),
              accounts.length > 0
                ? h(Dropdown, {
                    label: L.accounts,
                    value: (accounts.find((a) => a.active) ?? accounts[0]).hash,
                    disabled: busy,
                    options: accounts.map((account) => ({
                      value: account.hash,
                      label: `${account.nickname ?? account.uidShort}${account.revoked ? ` · ${L.accountRevoked}` : account.expired ? ` · ${L.accountExpired}` : ""}`,
                    })),
                    onChange: (hash) => void switchAccount(hash),
                  })
                : h("span", { className: "wb-config-value" }, "—"),
              h("div", { className: "wb-row-actions" },
                h("button", {
                  type: "button",
                  className: "wb-button",
                  disabled: busy,
                  onClick: () => void beginLogin(auth?.sessionStale ? accounts.find(a => a.active)?.hash : undefined),
                }, auth?.sessionStale ? L.signIn : L.addAccount),
                accounts.length > 0
                  ? h("button", {
                      type: "button",
                      className: "wb-button",
                      disabled: busy,
                      onClick: () => void removeCurrent(),
                    }, L.removeCurrent)
                  : null,
                accounts.length > 0
                  ? h("button", {
                      type: "button",
                      className: "wb-button",
                      disabled: busy,
                      onClick: () => setRemoval({ all: true, accountSet }),
                    }, L.clearAll)
                  : null)),
            h("div", { className: "wb-note", style: { margin: "4px 0 0" } }, auth?.sessionStale ? L.sessionStale : L.addAccountHint)),
          // Daily check-in, in the same settings-row shape Qoder uses. The
          // schedule is opt-in: no claim is made until the user enables it.
          auth?.state === "signed-in" ? h("div", { className: "wb-checkin" },
            h("div", { className: "wb-config-row" },
              h("div", { className: "wb-config-label" },
                h("div", { className: "wb-config-title" }, L.checkIn),
                h("div", { className: "wb-config-desc" }, L.checkInHint)),
              h("div", { className: "wb-config-control" },
                h("label", { className: "wb-check" },
                  h("input", {
                    type: "checkbox",
                    checked: checkIn?.enabled === true,
                    disabled: busy,
                    onChange: (e) => void setCheckIn({ enabled: e.target.checked }),
                  }),
                  h("span", null, L.checkInOn)))),
            h("div", { className: "wb-row", style: { marginTop: 4 } },
              h("label", { className: "wb-label" }, L.checkInTime),
              h(Dropdown, {
                label: L.checkInTime,
                value: String(checkIn?.minuteOfDay ?? 605),
                disabled: busy,
                options: checkInTimeOptions(),
                onChange: (value) => void setCheckIn({ minuteOfDay: Number(value) }),
              }),
              h("div", { className: "wb-row-actions" },
                h("button", {
                  type: "button",
                  className: "wb-button",
                  disabled: busy,
                  onClick: () => void post(CHECKIN_PATH, { action: "now", provider }, status?.checkInKey),
                }, L.checkInNow))),
            Array.isArray(checkIn?.record?.logs) && checkIn.record.logs.length > 0
              ? h(React.Fragment, null,
                  // The title row stays OUTSIDE the scroll container: its
                  // scrollbar steals ~12px and pushed this button left of the
                  // two above it. Only the log lines need to scroll.
                  h("div", { className: "wb-row", style: { marginTop: 6 } },
                    h("span", { className: "wb-label" }, L.checkInLogs),
                    h("div", { className: "wb-row-actions" },
                      h("button", {
                        type: "button",
                        className: "wb-button wb-danger",
                        disabled: busy,
                        onClick: () => void post(CHECKIN_PATH, { action: "clear-logs", provider }, status?.checkInKey),
                      }, L.checkInClear))),
                  h("div", { className: "wb-checkin-logs" },
                    checkIn.record.logs.slice(0, 5).map(checkInRow)))
              : null)
          : null,
          auth?.accountRestricted ? h("div", { className: "wb-error", style: { marginTop: 4 } },
            L.accountRestricted,
            h("div", { className: "wb-note", style: { marginTop: 2 } }, String(auth.accountRestricted))) : null,

          auth?.state !== "signed-in" ? h("div", { className: "wb-note", style: { marginTop: 4 } }, L.signedOutHint) : null,
          auth?.reason ? h("div", { className: "wb-error", style: { marginTop: 4 } }, auth.reason) : null,
          login ? h("div", { style: { marginTop: 8 } },
            h("div", { className: "wb-row" },
              h("span", { className: "wb-note" }, L.waiting),
              h("a", { className: "wb-link", href: login.url, target: "_blank", rel: "noreferrer" }, L.openLogin)),
            slow ? h("div", { className: "wb-note", style: { marginTop: 4 } }, L.slowLogin) : null,
            slow && loginInfo ? h("div", { className: "wb-note", style: { marginTop: 2 } },
              `${L.diagnostic}: HTTP ${loginInfo.httpStatus ?? "—"} · ${loginInfo.contentType || "—"}${loginInfo.code === undefined ? "" : ` · code ${loginInfo.code}`} · ${loginInfo.polls ?? 0} ${L.polls}`) : null) : null),
        variant?.auth?.state === "signed-in" ? h("div", null,
          h("div", { className: "wb-row" },
            h("span", { className: "wb-label" }, L.catalog),
            h("div", { className: "wb-row-actions" },
              // The source/timestamp badge is deliberately gone: it duplicated
              // information and took the whole row hostage. Only the action stays.
              h("button", { type: "button", className: "wb-button", disabled: busy || loading, onClick: () => void post(MODELS_PATH, { action: "refresh", provider }, status.modelsKey) }, loading ? L.refreshing : L.refresh))),
          catalog.error ? h("div", { className: "wb-error", style: { marginTop: 4 } }, L.catalogError + catalog.error) : null,
          h("div", { className: "wb-row", style: { marginTop: 6 } },
            h("label", { className: "wb-check" },
              h("input", {
                type: "checkbox",
                checked: variant?.useMaximumContextWindow === true,
                disabled: busy,
                onChange: (e) => void post(MODELS_PATH, { action: "set-max-window", provider, enabled: e.target.checked }, status.modelsKey),
              }),
              h("span", null, L.maxWindow)),
            h("span", { className: "wb-note" }, L.maxWindowHint)),
          h("div", { className: "wb-row", style: { marginTop: 10 } },
            h("span", { className: "wb-label" }, L.models),
            h("input", { className: "wb-input", style: { maxWidth: 180, marginLeft: "auto" }, placeholder: L.search, value: query, onChange: (e) => setQuery(e.target.value) })),
          // A bare count: the paid count and the cache-hit readout were removed
          // — neither helped somebody picking a model.
          h("div", { className: "wb-note", style: { margin: "0 0 6px" } },
            `${shown.length} ${L.modelCount} · ${L.freeTag} ${shown.filter((m) => m.free).length}`),
          h("div", { className: "wb-models" },
            shown.length === 0
              ? h("div", { className: "wb-note" }, "—")
              : shown.map((m) => modelRow(m, { busy, setModelEnabled }))),
          h("div", { className: "wb-row", style: { marginTop: 6 } },
            h("button", { type: "button", className: "wb-button", disabled: busy, onClick: () => void setAllEnabled(true) }, L.enableAll),
            h("button", { type: "button", className: "wb-button", disabled: busy, onClick: () => void setAllEnabled(false) }, L.disableAll))) : null,
        variant?.auth?.state === "signed-in" ? h("div", null,
          h("div", { className: "wb-row" },
            h("span", { className: "wb-label" }, L.credits),
            variant?.creditsError ? h("span", { className: "wb-badge" }, L.creditsError + variant.creditsError) : null),
          credits && creditAccounts.length > 0 ? h("div", { className: "wb-quota", style: { marginTop: 6 } },
            creditAccounts.map((a, i) => {
              const size = Number(a.size) || 0
              const remain = Number(a.remain) || 0
              const pct = size > 0 ? Math.max(0, Math.min(100, Math.round((remain / size) * 100))) : 0
              return h("div", { key: `${a.packageName}-${i}`, className: "wb-quota-row" },
                h("span", { style: { minWidth: 96, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, title: a.packageName }, a.packageName),
                h("span", { className: "wb-bar" }, h("span", { style: { width: `${pct}%` } })),
                h("span", { style: { whiteSpace: "nowrap" } }, `${remain} / ${size}`),
                a.packageEndTime ? h("span", { className: "wb-note" }, `${L.creditsEnd} ${a.packageEndTime}`) : null)
            }),
            creditRemaining > 0 ? h("div", { className: "wb-note" }, `${L.creditsRemaining}: ${creditRemaining}`) : null)
            : credits ? h("div", { className: "wb-note" }, L.creditsNone) : null) : null,
        notice ? h("div", { className: "wb-error" }, notice) : null)
    }

    /**
     * The one card for both WorkBuddy editions.
     *
     * One panel with a variant tab, the way the Qoder connector does it: the
     * two editions share a card, a header and a status poll, and only the
     * section under the active tab differs.
     */
    function WorkBuddyCard({ panel = false } = {}) {
      useLocaleRevision()
      const [open, setOpen] = React.useState(panel)
      const [active, setActive] = React.useState("workbuddy-global")
      const [status, setStatus] = React.useState(null)
      const [loadError, setLoadError] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const loadId = React.useRef(0)
      React.useEffect(() => () => { loadId.current++ }, [])

      const load = React.useCallback(async () => {
        const requestId = ++loadId.current
        setLoading(true)
        try {
          const res = await fetch(STATUS_PATH, { headers: { accept: "application/json" } })
          if (!res.ok) throw new Error(String(res.status))
          const doc = await res.json()
          if (requestId !== loadId.current) return
          if (isStatus(doc)) { setStatus(doc); setLoadError(null) }
          else setLoadError(L.errorLoad)
        } catch {
          if (requestId === loadId.current) setLoadError(L.errorLoad)
        } finally {
          if (requestId === loadId.current) setLoading(false)
        }
      }, [])

      // The status is cheap (it reads the cached catalog and the stored
      // credential — never the upstream), and the collapsed header shows the
      // sign-in state, so it is loaded whether the card is open or not.
      React.useEffect(() => {
        void load()
        const timer = setInterval(() => void load(), 60_000)
        return () => clearInterval(timer)
      }, [load])

      const variant = status?.variants?.[active]
      /** A tab's dot: green when that edition has usable models, amber while loading. */
      const dotClass = v => (v?.auth?.state === "signed-in" && v.available !== false ? "wb-dot wb-dot-on" : status === null ? "wb-dot wb-dot-load" : "wb-dot")

      return h("div", { className: "wb-card" },
        h("style", null, css),
        !panel && h("button", { type: "button", className: "wb-head", onClick: () => setOpen((v) => !v), "aria-expanded": open },
          h("span", null,
            h("span", { className: "wb-title" }, L.title),
            h("div", { className: "wb-sub" }, L.subtitle, status?.version ? ` · v${status.version}` : null)),
          variant?.auth?.state === "signed-in"
            ? h("span", { className: "wb-badge wb-good" }, variant.auth.nickname ?? variant.displayName)
            : status
              ? h("span", { className: "wb-badge" }, L.signedOut)
              : null,
          h("span", { className: `wb-chev${open ? " wb-open" : ""}`, "aria-hidden": "true" }, "›")),
        open ? h("div", { className: "wb-body" },
          h("div", { className: "wb-tabs", role: "tablist", "aria-label": L.title },
            h("button", { type: "button", role: "tab", className: "wb-tab", "aria-selected": active === "workbuddy-global", onClick: () => setActive("workbuddy-global") },
              h("span", { className: dotClass(status?.variants?.["workbuddy-global"]), "aria-hidden": "true" }),
              h("span", null, L.tabGlobal)),
            h("button", { type: "button", role: "tab", className: "wb-tab", "aria-selected": active === "workbuddy", onClick: () => setActive("workbuddy") },
              h("span", { className: dotClass(status?.variants?.["workbuddy"]), "aria-hidden": "true" }),
              h("span", null, L.tabCN))),
          loadError ? h("div", { className: "wb-error" }, loadError, " ", h("button", { type: "button", className: "wb-button", onClick: () => void load() }, L.retry)) : null,
          status ? h(VariantSection, { key: active, provider: active, status, load, loading }) : h("div", { className: "wb-note" }, loading ? "…" : "—")) : null)
    }

    const PACKAGE_NAME = "@sixzjd/dsh-workbuddy-connect"
    const SETTINGS_SECTION_SLOT = "settings.section"
    const SETTINGS_SECTION_ID = "workbuddy"
    const SETTINGS_SECTION_ORDER = 900
    const BUNDLE_CONFIG_SLOT = "plugins.bundle.config"
    const DIAGNOSTICS_SLOT = "plugins.detail.section"
    const DIAGNOSTICS_ID = "dsh-workbuddy-connect-diagnostics"
    const DIAGNOSTICS_ORDER = 50

    // Both settings surfaces share the same preference and live registration.
    // A hidden panel keeps its main slot so an already open page stays usable.
    function createSidebar(slots) {
      let state = { enabled: false, ready: false, saving: false, failed: false }
      let key
      let pending
      const listeners = new Set()
      const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
      const update = patch => {
        state = { ...state, ...patch }
        for (const fn of listeners) fn()
      }
      const load = () => {
        if (pending || state.ready) return pending
        pending = fetch(PREFERENCES_PATH, { headers: { accept: "application/json" } })
          .then(async res => {
            if (!res.ok) throw new Error(String(res.status))
            const doc = await res.json()
            if (!doc.preferencesKey || typeof doc.preferences?.showSidebarPanel !== "boolean") throw new Error("preferences")
            key = doc.preferencesKey
            update({ enabled: doc.preferences.showSidebarPanel, ready: true, failed: false })
          })
          .catch(() => update({ failed: true }))
          .finally(() => { pending = undefined })
        return pending
      }
      const toggle = async () => {
        if (!state.ready || state.saving) return
        const enabled = !state.enabled
        update({ saving: true, failed: false })
        try {
          const res = await fetch(PREFERENCES_PATH, {
            method: "POST",
            headers: { "content-type": "application/json", "x-dsh-workbuddy-connect-key": key },
            body: JSON.stringify({ action: "set", showSidebarPanel: enabled }),
          })
          const doc = res.ok && await res.json()
          if (!doc?.ok || doc.preferences?.showSidebarPanel !== enabled) throw new Error("preferences")
          update({ enabled, saving: false })
        } catch {
          update({ saving: false, failed: true })
        }
      }
      slots.inject("main", () => {
        const removePage = slots.register({ name: "main", key: SETTINGS_SECTION_ID }, WorkBuddyPanel)
        const stop = slots.inject("sidebar.panellist", () => {
          let removeIcon
          const sync = () => {
            if (state.enabled && !removeIcon) {
              removeIcon = slots.register({
                name: "sidebar.panellist", id: SETTINGS_SECTION_ID, order: 100, label: "WorkBuddy",
              }, WorkBuddyIcon)
            } else if (!state.enabled && removeIcon) {
              removeIcon()
              removeIcon = undefined
            }
          }
          const unsubscribe = subscribe(sync)
          sync()
          void load()
          return () => { unsubscribe(); removeIcon?.() }
        })
        return () => { stop?.(); removePage() }
      })
      return { subscribe, getSnapshot: () => state, load, toggle }
    }

    function SidebarSwitch({ sidebar }) {
      useLocaleRevision()
      const { ready, enabled, saving, failed } = React.useSyncExternalStore(sidebar.subscribe, sidebar.getSnapshot)
      React.useEffect(() => { void sidebar.load() }, [sidebar])
      return h("div", { className: "wb-card wb-sidebar-setting" },
        h("div", { className: "wb-config-label" },
          h("span", { className: "wb-title" }, L.showSidebar),
          failed ? h("span", { className: "wb-error", role: "alert" }, ready ? L.sidebarSaveFailed : L.errorLoad)
            : h("span", { className: "wb-config-desc" }, L.showSidebarHint)),
        !ready && failed ? h("button", { type: "button", className: "wb-button", onClick: sidebar.load }, L.retry)
          : h("button", { type: "button", role: "switch", className: "wb-switch",
            "aria-label": L.showSidebar, "aria-checked": enabled, disabled: !ready || saving, onClick: sidebar.toggle }))
    }

    // Traced from the alpha channel of assets/icon.png. Use the host's ink
    // for both the narrow rail and the expanded, theme-aware navigation row.
    function WorkBuddyIcon({ size = 18 }) {
      return h("svg", { width: size, height: size, viewBox: "40 40 432 432", fill: "currentColor", "aria-hidden": true },
        h("path", { transform: "translate(0 512) scale(1 -1)", d: "M188 389 c-19 -5 -25 -9 -74 -57 -53 -52 -57 -58 -57 -82 0 -24 6 -34 46 -75 40 -41 51 -48 78 -48 27 -1 28 0 102 75 l60 60 -25 -1 c-31 -1 -24 4 -65 -37 -39 -41 -41 -41 -59 -41 -17 -1 -20 1 -49 30 -37 37 -37 34 9 80 34 34 36 36 48 37 10 0 16 -2 27 -13 l9 -8 17 16 c9 9 18 17 19 18 l2 3 -14 14 c-27 26 -48 34 -74 29z M331 367 c-16 -3 -24 -8 -47 -29 -44 -41 -70 -66 -88 -84 l-20 -20 31 0 c44 0 35 -4 76 36 39 39 38 39 52 38 11 0 14 -2 36 -23 31 -32 31 -34 -8 -73 -30 -29 -31 -29 -46 -29 -10 0 -14 1 -22 7 l-5 4 -18 -18 -18 -17 9 -9 c34 -34 72 -38 105 -10 14 12 76 77 79 84 10 19 10 39 0 59 -3 5 -56 60 -68 71 -13 10 -32 15 -48 13z" }))
    }

    function WorkBuddyPanel() {
      return h("div", { className: "wb-panel" },
        h("div", { "data-window-drag": "", className: "wb-panel-top" }),
        h("div", { className: "wb-panel-inner" },
          h("h1", null, "WorkBuddy"),
          h(WorkBuddyCard, { panel: true })))
    }

    /** One edition's diagnostic summary; never includes credentials or account ids. */
    function diagnosticStatus(variant) {
      if (variant?.issue) {
        return variant.available === true
          ? { label: L.diagNeedsAttention, tone: "" }
          : { label: L.diagUnavailable, tone: "wb-error" }
      }
      if (variant?.available === true) return { label: L.diagReady, tone: "wb-good" }
      if (variant?.auth?.state === "signed-in") return { label: L.diagNeedsAttention, tone: "" }
      return { label: L.diagUnavailable, tone: "wb-error" }
    }

    function diagnosticIssue(variant) {
      if (variant?.issue === "status") return L.issues.status
      if (variant?.issue === "catalog") return L.issues.catalog
      if (variant?.issue === "credentials") return variant?.auth?.reason || L.issues.credentials
      if (variant?.issue === "restricted") return variant?.auth?.accountRestricted ? L.accountRestricted : L.issues.restricted
      if (variant?.issue === "session") return variant?.auth?.sessionStale ? L.sessionStale : L.issues.session
      return variant?.issue ? (L.issues[variant.issue] || variant.issue) : L.diagNoIssue
    }

    function diagnosticModels(variant) {
      const models = Array.isArray(variant?.catalog?.models) ? variant.catalog.models : []
      return models.filter((model) => model?.enabled !== false).length
    }

    /**
     * Plugin detail diagnostics. DSH renders this list slot for a bundle or row
     * detail page; returning null keeps every other package's page untouched.
     */
    function PluginDiagnostics(props) {
      const { subject } = props
      const revision = useLocaleRevision()
      const [state, setState] = React.useState({ loading: true, status: null, error: null })
      const requestId = React.useRef(0)
      const packageName = subject?.pkg?.name
      const belongs = packageName === PACKAGE_NAME
        && (subject.kind === "bundle" || subject.kind === "row")

      const load = React.useCallback(async () => {
        const current = ++requestId.current
        setState((previous) => ({ ...previous, loading: true, error: null }))
        try {
          const res = await fetch(STATUS_PATH, { headers: { accept: "application/json" } })
          if (!res.ok) throw new Error(String(res.status))
          const doc = await res.json()
          if (current !== requestId.current) return
          if (isStatus(doc)) setState({ loading: false, status: doc, error: null })
          else setState({ loading: false, status: null, error: true })
        } catch {
          if (current === requestId.current) setState({ loading: false, status: null, error: true })
        }
      }, [])

      React.useEffect(() => {
        if (!belongs) return undefined
        void load()
        return () => { requestId.current += 1 }
      }, [belongs, load])

      if (!belongs) return null

      const status = state.status
      const variants = status?.variants && typeof status.variants === "object" ? status.variants : {}
      const entries = Object.values(variants)

      return h("section", { className: "wb-diag", "data-workbuddy-diagnostics": true, "data-locale-revision": revision },
        h("style", null, css),
        h("div", { className: "wb-diag-head" },
          h("div", null,
            h("div", { className: "wb-config-title" }, L.diagTitle),
            h("div", { className: "wb-config-desc" }, L.diagSubtitle)),
          h("button", { type: "button", className: "wb-button", disabled: state.loading, onClick: () => void load() },
            state.loading ? L.diagLoading : L.diagRefresh)),
        state.error ? h("div", { className: "wb-error", role: "alert" }, L.errorLoad) : null,
        state.loading && status === null
          ? h("div", { className: "wb-note" }, L.diagLoading)
          : status === null
            ? null
            : h(React.Fragment, null,
                h("div", { className: "wb-note" }, `${L.diagVersion}: ${status.version || L.diagUnknown}`),
                entries.length === 0
                  ? h("div", { className: "wb-note" }, L.diagUnknown)
                  : h("div", { className: "wb-diag-list" },
                      entries.map((variant) => {
                        const summary = diagnosticStatus(variant)
                        return h("div", { key: variant.provider || variant.displayName, className: "wb-diag-row" },
                          h("div", { className: "wb-diag-name" },
                            h("span", { className: "wb-config-title" }, variant.displayName || variant.provider || L.diagUnknown),
                            h("span", { className: `wb-badge ${summary.tone}` }, summary.label)),
                          h("div", { className: "wb-diag-detail" },
                            h("span", null, `${L.diagStatus}: ${variant.auth?.state === "signed-in" ? (variant.auth?.sessionStale ? L.accountRevoked : L.diagSignedInAs) : variant.auth?.state === "signed-out" ? L.signedOut : L.diagUnknown}`),
                            h("span", null, `${L.diagIssue}: ${diagnosticIssue(variant)}`),
                            h("span", null, `${L.diagModels}: ${diagnosticModels(variant)}`)))
                      }))),
        h("details", { className: "wb-usage" },
          h("summary", null, L.usageTitle),
          h("dl", null, L.usageRows.map(([label, description]) =>
            h(React.Fragment, { key: label }, h("dt", null, label), h("dd", null, description))))))
    }

    const inject = ["slots", "locale"]

    function apply(ctx) {
      const sidebar = createSidebar(ctx.slots)
      function WorkBuddySettingsSection() {
        return h("div", { className: "wb-settings" }, h(SidebarSwitch, { sidebar }), h(WorkBuddyCard))
      }
      const locale = ctx.locale
      const syncLocale = (value) => setLocale(value)
      syncLocale(locale?.getLocale?.() ?? locale?.getSnapshot?.() ?? "en")
      const unsubscribeLocale = ctx.locale.subscribe(() => {
        syncLocale(locale.getLocale?.() ?? locale.getSnapshot?.())
      })

      try {
        ctx.slots.inject(SETTINGS_SECTION_SLOT, () => {
          try {
            return ctx.slots.register({
              name: SETTINGS_SECTION_SLOT,
              id: SETTINGS_SECTION_ID,
              order: SETTINGS_SECTION_ORDER,
              label: () => L.title,
            }, WorkBuddySettingsSection)
          } catch (error) {
            console.error("[dsh-workbuddy-connect] could not register the settings card:", error)
            note("section", error)
            return undefined
          }
        })
      } catch (error) {
        console.error("[dsh-workbuddy-connect] could not register the settings card:", error)
        note("apply", error)
      }

      // DSH 0.4's plugin detail page renders a bundle's own configuration from
      // this keyed slot. The same card is also a settings.section entry, so
      // Settings → WorkBuddy and the Plugins detail page share one component.
      try {
        ctx.slots.inject(BUNDLE_CONFIG_SLOT, () => {
          try {
            return ctx.slots.register({
              name: BUNDLE_CONFIG_SLOT,
              key: PACKAGE_NAME,
            }, WorkBuddySettingsSection)
          } catch (error) {
            console.error("[dsh-workbuddy-connect] could not register the bundle configuration:", error)
            note("bundle-config", error)
            return undefined
          }
        })
      } catch (error) {
        console.error("[dsh-workbuddy-connect] could not register the bundle configuration:", error)
        note("bundle-config-apply", error)
      }

      try {
        ctx.slots.inject(DIAGNOSTICS_SLOT, () => {
          try {
            return ctx.slots.register({
              name: DIAGNOSTICS_SLOT,
              id: DIAGNOSTICS_ID,
              order: DIAGNOSTICS_ORDER,
              label: () => L.diagTitle,
            }, PluginDiagnostics)
          } catch (error) {
            console.error("[dsh-workbuddy-connect] could not register plugin diagnostics:", error)
            note("diagnostics", error)
            return undefined
          }
        })
      } catch (error) {
        console.error("[dsh-workbuddy-connect] could not register plugin diagnostics:", error)
        note("diagnostics-apply", error)
      }

      ctx.effect?.(() => () => {
        try { unsubscribeLocale?.() } catch {}
      })
    }

    return { inject, apply }
  },
})
