// 仅在受控端生成 DSH headless 覆盖层。引擎不启动 DSH，也不解析或复制密钥文件。
import {readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {endpointSchema, resolveLlmSettings, seatSchema} from '../dist/src/runtime/llm-settings.js';

const repo = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const disabled = [
  'session-title-llm', 'session-telemetry-otel', 'agent-instructions', 'skill-filesystem',
  'llm-deepseek', 'llm-deepseek-account', 'tool-working-directory', 'tool-bash', 'tool-pwsh',
  'tool-fs', 'tool-fs-search', 'tool-jobs', 'tool-skill', 'tool-agent-team', 'tool-subagent',
  'tool-subagent-control', 'tool-subagent-fork', 'tool-workflow', 'tool-web', 'tool-todo',
  'tool-goal', 'plan-mode', 'mcp-resources', 'command-feedback',
];

function fail(code) { throw new Error(code); }
function endpoint(value) {
  const u = new URL(value);
  if (u.username || u.password || u.search || u.hash || /\$\{|[\r\n]/.test(value)) fail('ENDPOINT_INVALID');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['127.0.0.1','[::1]'].includes(u.hostname))) {
    fail('SECURE_ENDPOINT_REQUIRED');
  }
  return u.href;
}

function generate({seat, role, llm = '.runtime/dm/llm.json', gateway, mcp, output, vision = false}) {
  if (vision && role !== 'dm') fail('BAD_ARGUMENTS');
  if (!['red:fulda','blue:fulda'].includes(seat) || !['dm','ga'].includes(role) || !mcp || !output) fail('BAD_ARGUMENTS');
  const target = resolve(output);
  const dir = realpathSync(dirname(target));
  const rel = relative(repo, dir);
  if (!(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))) fail('EXTERNAL_DIRECTORY_REQUIRED');
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const source = endpointSchema.parse(read(llm));
  const profile = role === 'dm' && source.profiles_file
    ? seatSchema.parse(read(resolve(dirname(llm),source.profiles_file))[seat]) : {};
  const {model, apiFormat, endpoint: url, contextWindow} = resolveLlmSettings({
    baseUrl:endpoint(gateway ?? source.base_url), model:source.model, apiFormat:source.api_format ?? 'auto',
    routes:source.model_routes, defaults:{context_window:source.context_window}, profiles:{[seat]:profile},
  }, seat);
  if (!/^[\w.:/-]+$/.test(model)) fail('MODEL_INVALID');
  const provider = 'fulda-relay', chat = apiFormat === 'chat_completions';
  const route = {
    apiKeyEnv:'FULDA_DSH_LLM_KEY', api:chat ? 'openai-completions' : 'openai-responses',
    baseURL:url.replace(/\/(chat\/completions|responses)$/, ''),
    ...(chat ? {compat:{supportsDeveloperRole:false, maxTokensField:'max_tokens'}} : {}),
    models:[{id:model, input:vision?['text','image']:['text'], ...(contextWindow ? {contextWindow} : {})}],
  };
  const task = role === 'dm' ? '自主决定本席行动，审核通过后由你核对版本并确认。' : '只审核、提问、补全缺项，不改变目标或代为确认。';
  const patch = [
    ...disabled.map(id => ({id, disabled:true})),
    {id:'credentials', disabled:false, config:{watch:false}},
    {id:'llm-pi-ai', config:{providers:{[provider]:route}}},
    {id:'agent-default-model', config:{provider, model}},
    {id:'system-prompt', config:{includeRuntimeContext:false, personaPrefix:
      `你是富尔达兵棋 ${seat} 的 ${role.toUpperCase()}。${task}${vision?'用 intelligence_map 查看总图，按需用基线和标号看局部，图像不可读时改查文字。':'只查文字情报，不调用 intelligence_map。'}只使用 fulda MCP，先查 work_stamp、get_work_context 和 document_read(id=external)。身份或工作线不一致立即停止。`}},
    {insert:[{id:'fulda-seat',name:'@deepseek-ai/dsh-mcp-client',inject:['credentials','tools',...(vision?['attachments','llm']:[])],config:{
      serverName:'fulda', transport:'streamable-http', url:endpoint(mcp),
      headers:{Authorization:'Bearer ${credential:FULDA_SEAT_TOKEN}'}, expandTemplates:true,
      failOnStartupError:true, startupTimeoutMs:15000,
    }}]},
  ];
  // JSON 是 YAML 的子集，不把配置值拼进脚本或 !!js 表达式。
  writeFileSync(target, JSON.stringify(patch,null,2)+'\n', {flag:'wx',mode:0o600});
  console.log(JSON.stringify({seat, role, model, api:route.api, credentialsCopied:false}));
}

try {
  const options = Object.fromEntries(['seat','role','mcp','output','gateway','llm'].map(k=>[k,{type:'string'}]));
  generate(parseArgs({options:{...options,vision:{type:'boolean'}}}).values);
} catch (error) {
  const messages = {
    SECURE_ENDPOINT_REQUIRED:'需要 HTTPS 或隔离环境内受保护的回环转发地址',
    EXTERNAL_DIRECTORY_REQUIRED:'输出目录须在仓库外',
    BAD_ARGUMENTS:'用法：node scripts/fulda-dsh.mjs --seat blue:fulda --role dm --mcp <席位端点> --output <新文件> [--llm <文件>] [--gateway <转发地址>] [--vision（仅 DM）]',
  };
  console.error(Object.hasOwn(messages,error.message) ? messages[error.message] : '生成失败，请核实模型、席位、地址、目录权限及文件是否已存在');
  process.exitCode=1;
}
