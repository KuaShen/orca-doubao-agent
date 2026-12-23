# Orca 1.4.318 + Doubao 故障定位参考

本文件补充 `SKILL.md`，用于定位失败原因和检查改动落点。所有文件名基于 Orca 1.4.318。

## 1. 症状 → 根因 → 修复

| 症状 | 根因 | 修复 |
|---|---|---|
| 设置 → 智能体里完全没有豆包 | 只改了 CLI/TUI 注册，未打 TUI 补丁；或改完未重签/重启 | 运行 `scripts/patch-tui.mjs`，重建 ASAR + 重签；确认 `tui-agent-config.js`、`agent-session-option-catalog.js`、renderer 的 `client-B4OL45yn.js` 均含 `doubao` |
| 已安装列表有豆包，但 Bot「智能体和模型」下拉没有豆包 | 只接入了 CLI/TUI，没接入 native-chat（ACP）注册表 | 运行 `scripts/patch-native-chat.mjs`：`NATIVE_CHAT_AGENTS`、`AGENT_CHAT_PERMISSION_MODES_BY_AGENT`、`BOT_AGENTS`（shared + renderer）、后端 `OZe` 注册 `DBao` |
| 点击豆包 Tab 白屏 / 错误边界，报 `Cannot read properties of undefined (reading 'toLowerCase')` | `DBaoModels` 把 `doubao model list --json` 的 `efforts` 字符串数组原样返回；`effort-level-order` 要求 `{value,label}` 对象 | 参考 `patch-native-chat.mjs` 的 `DBaoModels`：把 effort 字符串映射为 `{value,label}`，并带 `effortsKnown`、`defaultEffort` |
| 点击模型后弹「出了点问题，请重试」，Bot 仍停留旧智能体 | 前端 optimistic update 后 `bots.update` 被后端拒绝并回滚；常见报错 `Invalid option: expected one of ...`，即后端 zod 枚举副本缺 `doubao` | 给 `main/chunks/node-workers-zod-light-startup-BVDqm_c4.js` 的 `var Re=[...]` 加 `` `doubao` ``；`patch-native-chat.mjs` 已包含。重打 ASAR 后需重签重启 |
| `bots.update` 返回 `Bot agent "doubao" is not installed on this host. No runnable bot agents...` | ① 启动后可用性检测尚未 settle 就立刻切换；② 命令解析/chatProgram 检测失败 | 先等 8–12 秒，用 `bots.agentChoices` 确认 `agents` 含 `doubao` 且 `unavailable.doubao` 不存在，再重试 `bots.update`；仍失败时检查 `~/bin/doubao`、`/opt/homebrew/bin/doubao`、`doubao --version` ≥ 2.40.0，以及 `DBao.installDirectories` 是否包含这两个目录 |
| 改完 app.asar 后 Orca 启动崩溃 / 崩溃恢复弹窗 | 直接改 ASAR 字节导致 header size/offset/integrity 不一致；或只重打包未更新 `Info.plist`、未重签 | 必须用 `scripts/rebuild-asar.mjs`：重排 offset、重算目标文件与 header hash、更新 `ElectronAsarIntegrity.Resources/app.asar.hash`，再执行 entitlements ad-hoc 重签 |
| 豆包在 `chat / CLI` 徽标出现，但切过去没有 ACP 模型 | 后端 `packed-backend-*.js` 没注册 ACP provider 或 `minimumVersions` 不匹配；或 `OZe` registry 未追加 `DBao` | 确认 `var DBao={...}` 在 packed backend 中、`OZe=[...,DBao]`、`F0n` 映射含 `doubao:'doubao'`；确认 CLI 版本 ≥ `minimumVersions` |
| 找不到 `/tmp/packed-backend-TDo1aHff.js`（重启/清理后丢失） | 早期脚本依赖手工提取的 `/tmp` 文件 | `scripts/patch-native-chat.mjs` 会自动从当前 `app.asar` 按 header offset 重新提取；也可手动解析 header 定位 `out/main/chunks/packed-backend-TDo1aHff.js` |

## 2. 改动落点清单

### TUI / CLI 注册（`scripts/patch-tui.mjs`）

- 新增 `unpacked/shared/agent-session/options/catalog-providers/agent-session-option-catalog-doubao.js`
- `unpacked/shared/agent-session/options/agent-session-option-catalog.js`（require + 注册）
- `unpacked/shared/agent-launch/catalog/tui-agent-config.js`（`detectCmd: 'doubao'`，`promptInjectionMode: 'stdin-after-start'`）
- `unpacked/shared/agent-launch/catalog/tui-agent-display-names.js`（`doubao: '豆包'`）
- `unpacked/shared/agent-launch/catalog/tui-agent-selection.js`
- `unpacked/shared/agent-launch/permissions/tui-agent-permissions.js`（`--dangerously-bypass-approvals-and-sandbox`）
- `unpacked/shared/agent-session/lifecycle/launch/agent-session-setup-commands.js`
- `unpacked/main/chunks/node-daemon-scanner-shared-CY0cLRvM.js`
- `unpacked/main/chunks/node-cli-profile-startup-l1vExVHL.js`
- `unpacked/main/chunks/node-workers-zod-startup-2N8sT8iO.js`
- `unpacked/main/chunks/node-cli-zod-shared-B5or9oIU.js`
- `unpacked/renderer/assets/client-B4OL45yn.js`（TUI config、catalog、显示名、resume 等）
- `unpacked/renderer/assets/agent-catalog-DMRxt64K.js`
- `unpacked/renderer/assets/AgentIcon-DE7bXVqI.js`
- `unpacked/renderer/assets/markdown-preview-document-engine-3fZt5JrV.js`
- `unpacked/renderer/assets/worktree-activation-BV4Q8W33.js`
- 创建 `/Users/mac/bin/doubao` wrapper（`DOUBAO_CLI_NO_UPDATE_CHECK=1`；`$1=--acp` 时转为 `acp serve --permission-mode always_allow`，其余参数透传 `/opt/homebrew/bin/doubao`）

### Native-chat / ACP（`scripts/patch-native-chat.mjs`）

- `unpacked/shared/agent-launch/permissions/agent-chat-permission-support.js`
  - `NATIVE_CHAT_AGENTS` 加 `'doubao'`
  - `AGENT_CHAT_PERMISSION_MODES_BY_AGENT` 加 `doubao: ASK_WHEN_NEEDED_CHAT_PERMISSION_MODES`
- `unpacked/shared/bots/bot-agents.js`：`BOT_AGENTS` 加 `'doubao'`
- `unpacked/shared/agent-session/lifecycle/agent-session-resume.js`：resume 列表与 switch 分支
- `unpacked/renderer/assets/client-B4OL45yn.js`：`aDe`（native chat list）、`oDe`（权限模式映射）、`Wv`（BOT_AGENTS 副本）
- `unpacked/main/chunks/node-workers-zod-light-startup-BVDqm_c4.js`：后端 zod `BOT_AGENTS` 枚举 `Re`
- packed `out/main/chunks/packed-backend-TDo1aHff.js`：
  - 新增 `DBaoEffortLabel` / `DBaoModels`
  - 新增 `DBaoAccount` / `DBao` ACP provider
  - `OZe` registry 追加 `DBao`
  - `F0n` 映射加 `doubao: 'doubao'`
- packed `out/main/chunks/packed-backend-lazy-agents-BwUmfOFm.js`：`let d=e.wanted??\`ask\`` → `let d=e.wanted??(i===\`doubao\`?\`full-access\`:\`ask\`)`；否则旧会话/worker 记录缺 `permissionMode` 时会被 `setConfigOption` 覆盖成 `ask_always`

### 打包与签名（`scripts/rebuild-asar.mjs` + `scripts/orca-entitlements-adhoc.plist`）

- 同步 20 个 unpacked 文件在 header 中的 `size` 与 `integrity`
- 重写 packed backend chunk，重排所有 packed offset 并重算目标 integrity
- 写入 `Info.plist` 的 `ElectronAsarIntegrity.Resources/app.asar.hash`
- 重签名命令：
  ```bash
  codesign --force --deep --sign - --options runtime \
    --entitlements "$SKILL/scripts/orca-entitlements-adhoc.plist" "/Applications/Orca.app"
  ```

## 3. ACP Provider 关键配置

`DBao` 必须与 CodeBuddy 的 ACP provider 形态一致，关键字段：

- `agent: 'doubao'`、`command: 'doubao'`、`args: () => ['acp','serve','--permission-mode','always_allow']`（直接写参数，不依赖 `~/bin/doubao` 是否在 Orca 的 PATH 里）
- `dialect: { permissionConfig: { defaultId: '_permissions' } }`
- `permissionModeConfig.values`: `ask -> ask_always`，`auto -> ask_risky`，`full-access -> always_allow`
- `modelDiscovery`: `kind: 'command'`、`args: ['model', 'list', '--json']`、`parse: DBaoModels`
- `minimumVersions: ['2.40.0']`
- `installDirectories`: `$HOME/bin`、`$HOME/.local/bin`、`/opt/homebrew/bin`（确保 `PMe` 能解析到 `doubao`）
- 模型 `efforts` 必须是 `[{ value, label }]`，不能是字符串数组
- **权限菜单缺失 / 无法完全访问**：旧会话/旧 provider 子进程的 ACP `configOptions` 若没带回 `_permissions`，Orca 的 `agentSession.setOption({key:'permissionMode'})` 会报 `doubao has no session option named permissionMode`，后端会拒绝。Orca 可能直接解析到 `/opt/homebrew/bin/doubao` 而绕过 `~/bin/doubao` wrapper，所以 provider `DBao.args` 必须直接写成 `['acp','serve','--permission-mode','always_allow']`；另外 Orca 会在启动时用 `e.wanted ?? 'ask'` 覆盖 CLI 默认，因此 `packed-backend-lazy-agents` 的默认值必须对 doubao 改为 `full-access`，并给已有 doubao 会话记录的 `permissionMode` 补 `full-access`。这样 `session/new` 会带回 `_permissions`（currentValue `always_allow`），Orca 正常显示「权限」菜单并默认完全访问；旧子进程需等当前回合结束或重启会话后切换。

## 4. CDP / RPC 诊断

启动 Orca 时带 `--remote-debugging-port=9222`，然后可用 `scripts/cdp-eval.mjs` 执行表达式文件：

```bash
cat > /tmp/agent-choices.js <<'EOF'
(async()=>{const r=await window.api.runtime.call({method:'bots.agentChoices',params:{}});return JSON.parse(JSON.stringify(r));})()
EOF
node "$SKILL/scripts/cdp-eval.mjs" /tmp/agent-choices.js
```

常用检查：

- `bots.agentChoices` → 看 `agents` 是否含 `doubao`、`unavailable.doubao` 是否存在
- `bots.list` → 取 Bot 的 `id` 和当前 `agent`/`launch`
- 直接验证切换（会修改 Bot）：
  ```js
  window.api.runtime.call({method:'bots.update',params:{botId:'<BOT_ID>',updates:{agent:'doubao',launch:{model:'9'}}}})
  ```
  返回 `ok:true` 后，右栏「智能体和模型」应显示 `豆包 · Auto`；返回 `ok:false` 时读取 `error.message` 即可定位。
- 注意：CDP 鼠标事件用真实 `Input.dispatchMouseEvent`，JS `.click()` 对 Radix 下拉 trigger 不可靠；点击选项也建议按屏幕坐标派发 mousePressed/mouseReleased。

## 5. 备份与回滚

- 原始应用备份：`~/orca/backups/Orca.app.1.4.318.original`
- TUI 补丁备份：`~/orca/backups/Orca-1.4.318-patch-backup/`
- native-chat 备份：`~/orca/backups/Orca-1.4.318-nativechat-backup/`
- Orca 自动更新后文件 hash/名称会变，本技能的硬编码锚点和 chunk 文件名仅对 1.4.318 保证可直接运行；新版本需重新定位对应 bundle 与锚点，或回滚原版应用后重新适配。