import {execFileSync} from 'node:child_process';
import {mkdirSync, writeFileSync, existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {verifyAtlas} from './fulda-atlas.mjs';
import {readStartup} from '../dist/src/config/startup.js';
import {makeCombatManifest, combatManifestRef} from '../dist/src/model/combat-rules.js';

// 第一次生成后固定启动清单。续推只读该清单，缺失时不覆盖旧局。
const root=resolve(process.argv[2] || '.runtime/central-fronts-v3');
const file=join(root,'startup.json');
verifyAtlas();
if(!existsSync(file)) {
  if(existsSync(join(root,'game'))) throw Error('请先恢复原启动清单');
  const config=JSON.parse(execFileSync(process.execPath,['scripts/build-central.mjs','--ground-fronts-v3','--stdout'],{encoding:'utf8',maxBuffer:4*1024*1024}));
  config.saveDir=config.viewer.saveDir=join(root,'game');
  config.logDir=join(root,'logs');config.preview.saveDir=join(root,'preview');
  mkdirSync(root,{recursive:true});writeFileSync(file,JSON.stringify(config),{flag:'wx'});
}
const config=readStartup(file);
if(config.combatRules?.version!=='R2'||config.combatRules.rules.r2Campaign?.groundFronts?.version!=='ground-fronts-v3'||
  !config.combatRules.rules.r2Campaign.cityControl || config.sector?.seats.slice().sort().join()!=='blue:fulda,red:fulda'||resolve(config.saveDir)!==join(root,'game')) throw Error('V3_CONFIG_REQUIRED');
console.log('V3 · 完整图集 · 规则摘要',combatManifestRef(makeCombatManifest(config.combatRules)).digest);
if(!process.argv.includes('--check')) {
  process.env.DASHTOFULDA_CONFIG=file;
  process.argv.push('--external');
  await import('../dist/src/demo/play.js');
}
