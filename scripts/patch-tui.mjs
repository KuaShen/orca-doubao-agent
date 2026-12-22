#!/usr/bin/env node
/**
 * Patch Orca (1.4.318) so the Doubao CLI ("doubao") shows up in its Agent list
 * as a first-class TUI agent, alongside the built-in CodeBuddy entry.
 *
 * - Adds the session-option catalog provider under shared/agent-session/options/catalog-providers
 * - Adds the TUI agent config / display name / auto-pick order / permission flag / setup commands
 * - Patches the bundled copies in main + renderer chunks (Orca ships bundled, not source)
 * - Installs ~/bin/doubao wrapper that disables Doubao CLI's interactive update prompt
 *
 * Backups of every touched file live in ~/orca/backups/Orca-1.4.318-patch-backup/.
 * Re-run this script after Orca auto-updates (file hashes change with each build).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP = '/Applications/Orca.app';
const OUT = path.join(APP, 'Contents/Resources/app.asar.unpacked/out');
const BACKUP_ROOT = path.join(process.env.HOME, 'orca/backups/Orca-1.4.318-patch-backup');
const WRAPPER = path.join(process.env.HOME, 'bin/doubao');
const DOUBAO_BIN = '/opt/homebrew/bin/doubao';
const ICON_PNG = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'doubao-icon.png');

function backup(rel) {
  const src = path.join(OUT, rel);
  const dest = path.join(BACKUP_ROOT, rel);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function patchFile(rel, edits) {
  const file = path.join(OUT, rel);
  backup(rel);
  let s = fs.readFileSync(file, 'utf8');
  for (const [name, fn] of edits) {
    const before = s;
    s = fn(s);
    if (s === before) {
      console.log(`  [skip/already] ${rel} :: ${name}`);
    } else {
      console.log(`  [patched] ${rel} :: ${name}`);
    }
  }
  fs.writeFileSync(file, s);
}

/** replace exact once (or append if newText idempotent already present) */
function replaceOnce(oldText, newText, label) {
  return (s) => {
    if (s.includes(newText)) return s; // already patched
    const i = s.indexOf(oldText);
    if (i < 0) throw new Error(`anchor not found: ${label || oldText.slice(0, 80)}`);
    return s.slice(0, i) + newText + s.slice(i + oldText.length);
  };
}

// ---------------------------------------------------------------- models
function loadDoubaoModels() {
  const out = execFileSync(DOUBAO_BIN, ['model', 'list', '--json'], {
    env: { ...process.env, DOUBAO_CLI_NO_UPDATE_CHECK: '1' },
    encoding: 'utf8',
  });
  for (const line of out.split('\n').reverse()) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    const m = JSON.parse(t);
    if (m.result?.models?.length) return m.result.models;
  }
  throw new Error('could not parse `doubao model list --json`');
}
const MODELS = loadDoubaoModels();
const EFFORT_LABELS = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
const ALL_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

// distinct (efforts+default) groups -> one effort option var each
const effortGroups = new Map();
for (const m of MODELS) {
  const efforts = (m.efforts?.length ? m.efforts : ALL_EFFORTS).slice();
  const def = efforts.includes(m.default_effort) ? m.default_effort : efforts.includes('medium') ? 'medium' : efforts[0];
  const key = efforts.join(',') + '|' + def;
  if (!effortGroups.has(key)) effortGroups.set(key, { efforts, def, varName: `DoubaoEffort${effortGroups.size}` });
}

// ---------------------------------------------------------------- 1) shared session-option catalog provider
const providerFile = path.join(OUT, 'shared/agent-session/options/catalog-providers/agent-session-option-catalog-doubao.js');
if (!fs.existsSync(path.join(BACKUP_ROOT, 'shared/agent-session/options/catalog-providers/agent-session-option-catalog-doubao.js'))) {
  // new file; no original to back up
}
const effortVarFor = (m) => {
  const efforts = (m.efforts?.length ? m.efforts : ALL_EFFORTS).slice();
  const def = efforts.includes(m.default_effort) ? m.default_effort : efforts.includes('medium') ? 'medium' : efforts[0];
  return effortGroups.get(efforts.join(',') + '|' + def).varName;
};
const sharedEffortDefs = [...effortGroups.values()].map(({ efforts, def, varName }) => `const ${varName} = {
    id: 'effort',
    label: 'Reasoning effort',
    category: 'thought_level',
    kind: {
        type: 'select',
        choices: [
${efforts.map((e) => `            { value: '${e}', label: '${EFFORT_LABELS[e] || e}' }`).join(',\n')}
        ],
        defaultValue: '${def}'
    },
    apply: {
        ...(0, agent_choice_cli_apply_1.agentChoiceCliApply)('doubao', [
            {
                kind: 'value',
                names: ['--effort'],
                lift: 'separate-and-long-equals'
            }
        ], '--effort')
    }
};`).join('\n');
const sharedModels = MODELS.map((m) => `        { id: '${m.id.replace(/'/g, "\\'")}', label: '${m.name.replace(/'/g, "\\'")}'${m.is_default ? ', isDefault: true' : ''}, options: [${effortVarFor(m)}] }`).join(',\n');
const sharedProvider = `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DOUBAO_SESSION_OPTION_CATALOG = void 0;
const agent_choice_cli_apply_1 = require("../../../agent-launch/choices/agent-choice-cli-apply");
${sharedEffortDefs}
exports.DOUBAO_SESSION_OPTION_CATALOG = {
    supportsWorkerLaunchPreferences: true,
    models: [
${sharedModels}
    ],
    modelApply: {
        ...(0, agent_choice_cli_apply_1.agentChoiceCliApply)('doubao', [
            {
                kind: 'value',
                names: ['--model'],
                lift: 'separate-and-long-equals'
            }
        ], '--model')
    },
    unknownModelOptions: [${[...effortGroups.values()].map((g) => g.varName).join(', ')}]
};
`;
if (!fs.existsSync(providerFile) || !fs.readFileSync(providerFile, 'utf8').includes('DOUBAO_SESSION_OPTION_CATALOG')) {
  fs.writeFileSync(providerFile, sharedProvider);
  console.log('  [created] shared/agent-session/options/catalog-providers/agent-session-option-catalog-doubao.js');
} else console.log('  [skip/already] shared doubao option catalog');

// ---------------------------------------------------------------- 2) shared JS additions
patchFile('shared/agent-session/options/agent-session-option-catalog.js', [
  ['require doubao provider', replaceOnce(
    'const agent_session_option_catalog_codebuddy_1 = require("./catalog-providers/agent-session-option-catalog-codebuddy");',
    'const agent_session_option_catalog_codebuddy_1 = require("./catalog-providers/agent-session-option-catalog-codebuddy");\nconst agent_session_option_catalog_doubao_1 = require("./catalog-providers/agent-session-option-catalog-doubao");'
  )],
  ['register doubao catalog', replaceOnce(
    '    codebuddy: agent_session_option_catalog_codebuddy_1.CODEBUDDY_SESSION_OPTION_CATALOG,',
    '    codebuddy: agent_session_option_catalog_codebuddy_1.CODEBUDDY_SESSION_OPTION_CATALOG,\n    doubao: agent_session_option_catalog_doubao_1.DOUBAO_SESSION_OPTION_CATALOG,'
  )],
]);

patchFile('shared/agent-launch/catalog/tui-agent-config.js', [
  ['tui config', replaceOnce(
    "    codebuddy: { detectCmd: 'codebuddy', detectCmdAliases: ['cbc'], promptInjectionMode: 'argv', argvPromptSeparator: '--' },",
    "    codebuddy: { detectCmd: 'codebuddy', detectCmdAliases: ['cbc'], promptInjectionMode: 'argv', argvPromptSeparator: '--' },\n    // prettier-ignore\n    doubao: { detectCmd: 'doubao', promptInjectionMode: 'stdin-after-start' },"
  )],
]);

patchFile('shared/agent-launch/catalog/tui-agent-display-names.js', [
  ['display name', replaceOnce(
    "    codebuddy: 'CodeBuddy',",
    "    codebuddy: 'CodeBuddy',\n    doubao: '豆包',"
  )],
]);

patchFile('shared/agent-launch/catalog/tui-agent-selection.js', [
  ['auto pick order', replaceOnce(
    "    'codebuddy',\n    'jcode'\n];",
    "    'codebuddy',\n    'jcode',\n    'doubao'\n];"
  )],
]);

patchFile('shared/agent-launch/permissions/tui-agent-permissions.js', [
  ['yolo args', replaceOnce(
    "    codebuddy: '--dangerously-skip-permissions',",
    "    codebuddy: '--dangerously-skip-permissions',\n    doubao: '--dangerously-bypass-approvals-and-sandbox',"
  )],
]);

patchFile('shared/agent-session/lifecycle/launch/agent-session-setup-commands.js', [
  ['setup commands', replaceOnce(
    "    {\n        agent: 'codebuddy',\n        loginCommand: ['codebuddy'],\n        slashCommand: '/login',\n        installCommand: 'npm install -g @tencent-ai/codebuddy-code'\n    },",
    "    {\n        agent: 'codebuddy',\n        loginCommand: ['codebuddy'],\n        slashCommand: '/login',\n        installCommand: 'npm install -g @tencent-ai/codebuddy-code'\n    },\n    {\n        agent: 'doubao',\n        loginCommand: ['doubao', 'login'],\n        installCommand: 'npm install -g @bytedance/doubao-cli'\n    },"
  )],
]);

// ---------------------------------------------------------------- 3) main-process chunks
patchFile('main/chunks/node-daemon-scanner-shared-CY0cLRvM.js', [
  ['main TUI config', replaceOnce(
    'codebuddy:{detectCmd:`codebuddy`,detectCmdAliases:[`cbc`],promptInjectionMode:`argv`,argvPromptSeparator:`--`},',
    'codebuddy:{detectCmd:`codebuddy`,detectCmdAliases:[`cbc`],promptInjectionMode:`argv`,argvPromptSeparator:`--`},doubao:{detectCmd:`doubao`,promptInjectionMode:`stdin-after-start`},'
  )],
]);

patchFile('main/chunks/node-cli-profile-startup-l1vExVHL.js', [
  ['main auto pick order', replaceOnce(
    '.codebuddy.jcode`.split(`.`)',
    '.codebuddy.jcode.doubao`.split(`.`)'
  )],
]);

patchFile('main/chunks/node-workers-zod-startup-2N8sT8iO.js', [
  ['main setup commands', replaceOnce(
    '{agent:`codebuddy`,loginCommand:[`codebuddy`],slashCommand:`/login`,installCommand:`npm install -g @tencent-ai/codebuddy-code`},',
    '{agent:`codebuddy`,loginCommand:[`codebuddy`],slashCommand:`/login`,installCommand:`npm install -g @tencent-ai/codebuddy-code`},{agent:`doubao`,loginCommand:[`doubao`,`login`],installCommand:`npm install -g @bytedance/doubao-cli`},'
  )],
]);

// main bundled option catalog copy (node-cli-zod-shared)
const minEffortDefsMain = [...effortGroups.values()].map(({ efforts, def, varName }) =>
  `${varName}={id:\`effort\`,label:\`Reasoning effort\`,category:\`thought_level\`,kind:{type:\`select\`,choices:[${efforts.map((e) => `{value:\`${e}\`,label:\`${EFFORT_LABELS[e] || e}\`}`).join(',')}],defaultValue:\`${def}\`},apply:{...O(\`doubao\`,[{kind:\`value\`,names:[\`--effort\`],lift:\`separate-and-long-equals\`}],\`--effort\`)}}`
).join(',');
const minModelsMain = MODELS.map((m) => `{id:\`${m.id}\`,label:\`${m.name}\`${m.is_default ? ',isDefault:!0' : ''},options:[${effortVarFor(m)}]}`).join(',');
const minCatalogMain = `${minEffortDefsMain},DoubaoCatalog={supportsWorkerLaunchPreferences:!0,models:[${minModelsMain}],modelApply:{...O(\`doubao\`,[{kind:\`value\`,names:[\`--model\`],lift:\`separate-and-long-equals\`}],\`--model\`)},unknownModelOptions:[${[...effortGroups.values()].map((g) => g.varName).join(',')}]}`;
patchFile('main/chunks/node-cli-zod-shared-B5or9oIU.js', [
  ['main doubao catalog object', replaceOnce(
    'unknownModelOptions:[en]},nn=[`none`,',
    `unknownModelOptions:[en]},${minCatalogMain},nn=[\`none\`,`
  )],
  ['main catalog map', replaceOnce(
    'ui={antigravity:gn,claude:er,codebuddy:tn,codex:rr,gemini:gr,cursor:Dr,grok:Lr,muse:zr,omp:Kr};',
    'ui={antigravity:gn,claude:er,codebuddy:tn,doubao:DoubaoCatalog,codex:rr,gemini:gr,cursor:Dr,grok:Lr,muse:zr,omp:Kr};'
  )],
]);

// ---------------------------------------------------------------- 4) renderer chunks
// agent-catalog: append doubao entry to P()
{
  const rel = 'renderer/assets/agent-catalog-DMRxt64K.js';
  patchFile(rel, [
    ['catalog entry', (s) => {
      const anchor = 'https://github.com/esengine/DeepSeek-Reasonix`}]}';
      const fixed = 'https://github.com/esengine/DeepSeek-Reasonix`},{id:`doubao`,label:`豆包`,cmd:`doubao`,homepageUrl:`https://www.doubao.com/`}]}';
      if (s.includes(fixed)) return s;
      // repair an earlier malformed insertion, then insert cleanly before the array/function close
      if (s.includes('DeepSeek-Reasonix`,{id:`doubao`')) {
        s = s.replace('DeepSeek-Reasonix`,{id:`doubao`', 'DeepSeek-Reasonix`},{id:`doubao`')
             .replace('https://www.doubao.com/`}}]}', 'https://www.doubao.com/`}]}');
        return s;
      }
      const i = s.indexOf(anchor);
      if (i < 0) throw new Error('agent-catalog anchor not found');
      return s.slice(0, i) + fixed + s.slice(i + anchor.length);
    }],
  ]);
}

// AgentIcon: add doubao icon to F map
{
  const rel = 'renderer/assets/AgentIcon-DE7bXVqI.js';
  patchFile(rel, [
    ['icon', (s) => {
      if (s.includes(',doubao:`data:image/png;base64,')) return s;
      const b64 = fs.readFileSync(ICON_PNG).toString('base64');
      const re = /,codebuddy:`data:image\/png;base64,[^`]*`/;
      const m = re.exec(s);
      if (!m) throw new Error('codebuddy icon anchor not found');
      return s.slice(0, m.index + m[0].length) + `,doubao:\`data:image/png;base64,${b64}\`` + s.slice(m.index + m[0].length);
    }],
  ]);
}

// client bundle
const clientEffortDefs = [...effortGroups.values()].map(({ efforts, def, varName }) =>
  `${varName}={id:\`effort\`,label:\`Reasoning effort\`,category:\`thought_level\`,kind:{type:\`select\`,choices:[${efforts.map((e) => `{value:\`${e}\`,label:\`${EFFORT_LABELS[e] || e}\`}`).join(',')}],defaultValue:\`${def}\`},apply:{...k0(\`doubao\`,[{kind:\`value\`,names:[\`--effort\`],lift:\`separate-and-long-equals\`}],\`--effort\`)}}`
).join(',');
const clientModels = MODELS.map((m) => `{id:\`${m.id}\`,label:\`${m.name}\`${m.is_default ? ',isDefault:!0' : ''},options:[${effortVarFor(m)}]}`).join(',');
const clientCatalog = `${clientEffortDefs},DoubaoCatalog={supportsWorkerLaunchPreferences:!0,models:[${clientModels}],modelApply:{...k0(\`doubao\`,[{kind:\`value\`,names:[\`--model\`],lift:\`separate-and-long-equals\`}],\`--model\`)},unknownModelOptions:[${[...effortGroups.values()].map((g) => g.varName).join(',')}]}`;
patchFile('renderer/assets/client-B4OL45yn.js', [
  ['display names vh', replaceOnce('codebuddy:`CodeBuddy`,openclaude:`OpenClaude`', 'codebuddy:`CodeBuddy`,doubao:`豆包`,openclaude:`OpenClaude`')],
  ['tui config', replaceOnce(
    'codebuddy:{detectCmd:`codebuddy`,detectCmdAliases:[`cbc`],promptInjectionMode:`argv`,argvPromptSeparator:`--`},',
    'codebuddy:{detectCmd:`codebuddy`,detectCmdAliases:[`cbc`],promptInjectionMode:`argv`,argvPromptSeparator:`--`},doubao:{detectCmd:`doubao`,promptInjectionMode:`stdin-after-start`},'
  )],
  ['setup commands', replaceOnce(
    '{agent:`codebuddy`,loginCommand:[`codebuddy`],slashCommand:`/login`,installCommand:`npm install -g @tencent-ai/codebuddy-code`},',
    '{agent:`codebuddy`,loginCommand:[`codebuddy`],slashCommand:`/login`,installCommand:`npm install -g @tencent-ai/codebuddy-code`},{agent:`doubao`,loginCommand:[`doubao`,`login`],installCommand:`npm install -g @bytedance/doubao-cli`},'
  )],
  ['option catalog object', replaceOnce(
    'unknownModelOptions:[zwe]},Vwe=[`none`,',
    `unknownModelOptions:[zwe]},${clientCatalog},Vwe=[\`none\`,`
  )],
  ['option catalog map', replaceOnce(
    'OEe={antigravity:Zwe,claude:DTe,codebuddy:Bwe,codex:ATe',
    'OEe={antigravity:Zwe,claude:DTe,codebuddy:Bwe,doubao:DoubaoCatalog,codex:ATe'
  )],
  ['yolo permission flag', replaceOnce(
    'codebuddy:`--dangerously-skip-permissions`,"claude-agent-teams"',
    'codebuddy:`--dangerously-skip-permissions`,doubao:`--dangerously-bypass-approvals-and-sandbox`,"claude-agent-teams"'
  )],
  ['auto pick order', replaceOnce('.codebuddy.jcode`.split(`.`)', '.codebuddy.jcode.doubao`.split(`.`)')],
  ['history label map', replaceOnce('codebuddy:`CodeBuddy`,qoder:`Qoder`', 'codebuddy:`CodeBuddy`,doubao:`豆包`,qoder:`Qoder`')],
  ['resume command', replaceOnce(
    "case`codebuddy`:return t.key===`session_id`?[`codebuddy`,`--resume`,r]:null;case`claude`:",
    "case`codebuddy`:return t.key===`session_id`?[`codebuddy`,`--resume`,r]:null;case`doubao`:return t.key===`session_id`?[`doubao`,`--resume`,r]:null;case`claude`:"
  )],
  ['package path map', replaceOnce(
    'codebuddy:[`node_modules/@tencent-ai/codebuddy-code/`],',
    'codebuddy:[`node_modules/@tencent-ai/codebuddy-code/`],doubao:[`node_modules/@bytedance/doubao-cli/`],'
  )],
  ['canonical ids', replaceOnce('codebuddy:`codebuddy`,openclaude:', 'codebuddy:`codebuddy`,doubao:`doubao`,openclaude:')],
]);

patchFile('renderer/assets/markdown-preview-document-engine-3fZt5JrV.js', [
  ['markdown display names', replaceOnce(
    'codebuddy:`CodeBuddy`,openclaude:`OpenClaude`',
    'codebuddy:`CodeBuddy`,doubao:`豆包`,openclaude:`OpenClaude`'
  )],
]);

patchFile('renderer/assets/worktree-activation-BV4Q8W33.js', [
  ['arg option map', replaceOnce(
    'codebuddy:[as,{kind:`effort`,aliases:[`--effort`]}],',
    'codebuddy:[as,{kind:`effort`,aliases:[`--effort`]}],doubao:[as,{kind:`effort`,aliases:[`--effort`]}],'
  )],
  ['resume case', replaceOnce(
    'case`qoder`:case`codebuddy`:case`claude`:',
    'case`qoder`:case`codebuddy`:case`doubao`:case`claude`:'
  )],
]);

// ---------------------------------------------------------------- 5) wrapper script
// Always keep the ACP launcher aligned: Orca invokes `doubao --acp`; the CLI
// only accepts `acp serve` and `--permission-mode always_allow` in that order.
// Starting ACP in always_allow both gives full access and makes Orca surface the
// permissions option (otherwise resumed/legacy chats have no permission menu).
{
  const wrapper = `#!/bin/sh\n# Orca resolves this wrapper before /opt/homebrew/bin/doubao.\nexport DOUBAO_CLI_NO_UPDATE_CHECK=1\nif [ "\${1-}" = "--acp" ]; then\n  shift\n  exec ${DOUBAO_BIN} acp serve --permission-mode always_allow "$@"\nfi\nexec ${DOUBAO_BIN} "$@"\n`;
  fs.mkdirSync(path.dirname(WRAPPER), { recursive: true });
  const prev = fs.existsSync(WRAPPER) ? fs.readFileSync(WRAPPER, 'utf8') : null;
  if (prev !== wrapper) {
    fs.writeFileSync(WRAPPER, wrapper, { mode: 0o755 });
    console.log(`  [updated] ${WRAPPER}`);
  } else console.log(`  [ok] ${WRAPPER}`);
}

console.log('done');