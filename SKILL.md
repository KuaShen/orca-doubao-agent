---
name: orca-doubao-agent
description: 将豆包 CLI（doubao）接入 macOS 上的 Orca.app（1.4.318），使其出现在 Orca 的智能体列表并同时支持 CLI/TUI 与原生聊天（ACP）/Bot 切换；排查或修复 Orca 中豆包缺失、有徽标但 Bot 下拉没有豆包、点击豆包 Tab 崩溃、切换模型弹“出了点问题，请重试”、`Invalid option`、`is not installed on this host` 等问题。适用于修改 Orca 打包资源、重建 app.asar/integrity、ad-hoc 重签名及用 CDP/RPC 验证。
---

# Orca + 豆包接入

针对 macOS 上的 `/Applications/Orca.app`（版本 **1.4.318**）把 `doubao` 做成一等智能体。Orca 同时维护两套注册表（CLI/TUI 与 native-chat/ACP），且同一份名单在 shared、renderer bundle、packed backend、unpacked worker chunk 里各有一份副本；只改一处会出现“看得到但切不过去”。

## 前置条件

- Orca 位于 `/Applications/Orca.app`，版本为 1.4.318；备份在 `~/orca/backups/`（脚本会自动创建）。
- `doubao` CLI 已安装（`/opt/homebrew/bin/doubao` 或 `~/bin/doubao`），`doubao --version` 输出 ≥ `2.40.0`。
- `doubao model list --json` 正常返回模型列表；`doubao --acp` 可启动并响应 `initialize`。
- 当前用户对 `/Applications/Orca.app` 有写权限。
- 如 Orca 版本不是 1.4.318，先停止照搬：chunk 文件名和压缩后的锚点会变，需要按 `references/troubleshooting.md` 的落点重新定位。

## 一键执行

```bash
SKILL="/Users/mac/Library/Application Support/Doubao/Default/.doubao/agent_mode/workspace/.user_skills/orca-doubao-agent"
node "$SKILL/scripts/apply-all.mjs"
sleep 10
node "$SKILL/scripts/verify-orca-doubao.mjs"
```

`apply-all.mjs` 依次执行：TUI/CLI 补丁 → native-chat/ACP 补丁 → 重建 ASAR → ad-hoc 重签 → 以 `--remote-debugging-port=9222` 重启。重启后等待 8–12 秒再执行 `verify-orca-doubao.mjs`，避免可用性探测尚未完成导致误判。

需要手动分步时：

```bash
node "$SKILL/scripts/patch-tui.mjs"
node "$SKILL/scripts/patch-native-chat.mjs"
pkill -f "/Applications/Orca.app/Contents/MacOS/Orca" || true
node "$SKILL/scripts/rebuild-asar.mjs"
codesign --force --deep --sign - --options runtime \
  --entitlements "$SKILL/scripts/orca-entitlements-adhoc.plist" "/Applications/Orca.app"
open -na "/Applications/Orca.app" --args --remote-debugging-port=9222
```

## 必须遵守的实现要点

1. **两套注册表都要补**
   - CLI/TUI：`tui-agent-config.js`、`tui-agent-display-names.js`、`tui-agent-selection.js`、`tui-agent-permissions.js`、`agent-session-setup-commands.js`、新增 `agent-session-option-catalog-doubao.js` 并注册到 `agent-session-option-catalog.js`；main/renderer 打包副本同步（见 `patch-tui.mjs`）。
   - native-chat/ACP：`NATIVE_CHAT_AGENTS`、`AGENT_CHAT_PERMISSION_MODES_BY_AGENT`、`BOT_AGENTS`（`shared/bots/bot-agents.js` + `renderer/assets/client-*.js`）、`agent-session-resume.js`；后端 packed `packed-backend-*.js` 注册 `DBao` ACP provider 与 `OZe` registry。
2. **后端 `BOT_AGENTS` zod 枚举还有隐藏副本**：`unpacked/main/chunks/node-workers-zod-light-startup-*.js` 中的 `var Re=[...]`。缺这里时点击豆包模型虽能选中，但 `bots.update` 会返回 `Invalid option: expected one of ...`，UI 弹「出了点问题，请重试」并回滚。
3. **模型 efforts 必须是对象**：`DBaoModels` 把 `doubao model list --json` 的字符串 `efforts` 映射为 `{ value, label }`，并设置 `effortsKnown` 与 `defaultEffort`。返回字符串数组会导致选择器崩溃：`Cannot read properties of undefined (reading 'toLowerCase')`。
4. **ACP Provider 配置对齐 CodeBuddy**：`agent: 'doubao'`、`command: 'doubao'`、`args: () => ['acp','serve','--permission-mode','always_allow']`（不要用旧别名 `--acp`：它和 `--permission-mode` 一起传会报 invalid_arguments，且不经过 `~/bin/doubao` wrapper 时无法默认完全访问）、`dialect.permissionConfig: { category: '_permissions', defaultId: '_permissions' }`、权限映射 `ask: ask_always` / `auto: ask_risky` / `full-access: always_allow`、`modelDiscovery: { kind: 'command', args: ['model','list','--json'], parse: DBaoModels }`、`minimumVersions: ['2.40.0']`、`installDirectories` 包含 `$HOME/bin`、`$HOME/.local/bin`、`/opt/homebrew/bin`。
5. **ASAR 不能裸改字节**：必须走 `rebuild-asar.mjs`（同步 unpacked header size/integrity、同时替换 packed backend 的 `packed-backend-TDo1aHff.js` 与 `packed-backend-lazy-agents-BwUmfOFm.js` 并重排 offset、重算 integrity、更新 `Info.plist` 的 `ElectronAsarIntegrity.Resources/app.asar.hash`），然后 ad-hoc 重签（entitlements 含 `com.apple.security.cs.disable-library-validation`）。否则 Electron 启动崩溃。
6. **wrapper**：`~/bin/doubao` 设置 `DOUBAO_CLI_NO_UPDATE_CHECK=1`；当第一参数为 `--acp` 时改为 `exec /opt/homebrew/bin/doubao acp serve --permission-mode always_allow "$@"`（`--acp` 是旧别名，和 `--permission-mode` 一起传会报 invalid_arguments），否则透传 `"$@"`。注意 Orca 的 PATH 可能不含 `~/bin`，可能直接解析 `/opt/homebrew/bin/doubao`，所以权限默认值不能只靠 wrapper，必须由 provider args 和 backend 默认值兜底。
7. **整个权限链路必须同时兜底，否则会出现“仍弹权限”或“启动后立刻被 evict”**：
   - `packed-backend-TDo1aHff.js`：DBao 的 `args` 固定 `acp serve --permission-mode always_allow`，`permissionModeConfig.values` 为 `ask→ask_always` / `auto→ask_risky` / `full-access→always_allow`，`dialect.permissionConfig: { category: '_permissions', defaultId: '_permissions' }`。
   - `packed-backend-lazy-agents-BwUmfOFm.js`：`let d=e.wanted??...` 对豆包默认 `full-access`（用 `typeof i==='string' && i.toLowerCase()==='doubao'`，因为 `i` 是显示名 `Doubao` 而不是 provider id）；`reportedPermissionMode()` 兼容 ACP `_permissions` 选项没有 `category` 的情况：`this.select(this.permissionCategory()) ?? this.idSelect(this.dialect.permissionConfig?.defaultId)`，否则 `always_allow` 读不回 `full-access`，`child.permissionMode` 为 null，启动 ready 后约 0.3 秒即被 `outgrown-child/permission-mode` 或权限切换 evict，表现为每 8 秒重启循环。
   - `packed-backend-lazy-agent-session--ImT9xSp.js`：`Bn()` 对 `t.provider==='doubao'` 返回 `t.permissionMode ?? 'full-access'`，保留记录里手动选择的 `ask/auto/full-access`；`node-daemon-zod-isolated-njHYaiBH.js` 的显示名 map 补 `doubao:'Doubao'`，否则 `agentName` 为 `undefined`、默认值判断失效。
   - 已有会话记录在 `~/Library/Application Support/Orca/agent-session-domain.db` 的 `agent_session_records.record_json` 中补 `permissionMode: "full-access"`（先退出 Orca 并备份）；Bot 自身的 `permissionMode` 也设为 `full-access`。Composer 左下角的「权限 完全访问」按钮仍可手动切回「请求批准 / 替我批准」。
8. **验证要等探测稳定**：重启后约 8–12 秒可用。`bots.update` 若报 `Bot agent "doubao" is not installed on this host`，先用 `scripts/verify-orca-doubao.mjs` 查看 `bots.agentChoices` 的 `agents` 和 `unavailable`；如果只是时序问题，等待后重试即可。

## 验证

- 运行 `node "$SKILL/scripts/verify-orca-doubao.mjs" --screenshot /tmp/orca-doubao.png`，确认 `bots.agentChoices` 返回的 `agents` 含 `doubao` 且 `unavailable.doubao` 不存在。
- 打开「设置 → 智能体 → 已安装」：豆包应带「聊天 / CLI」徽标。
- 打开 Bot 的「设置 → 智能体和模型」：左侧应有「豆包」Tab、20 个模型可选；点击模型后标题应变为 `豆包 · Auto`（或选中模型），且无错误 toast。
- 用 CDP 验证 UI 时使用 `Input.dispatchMouseEvent` 派发真实鼠标事件，不要用 JS `.click()` 操作 Radix 下拉。

## 故障排查

遇到具体报错先读 `references/troubleshooting.md`：其中包含症状 → 根因 → 修复对照表、完整改动落点清单、`DBao` ACP 配置、CDP/RPC 诊断命令和备份回滚路径。`scripts/cdp-eval.mjs` 可在 Orca 以 `--remote-debugging-port=9222` 运行时执行任意表达式文件，用于抓取 `bots.update` 等 RPC 的精确错误。