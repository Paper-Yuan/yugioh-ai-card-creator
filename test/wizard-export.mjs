// node test/wizard-export.mjs [empty fixture directory for ygopro-core]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';

globalThis.window = globalThis;
await import('../src/web/public/js/effect-recipes.js');
await import('../src/web/public/js/client-assembler.js');
await import('../src/web/public/js/client-cdb.js');
const assembler = new ClientScriptAssembler();
const cdb = new ClientCDBManager();
cdb.SQL = await initSqlJs();
const cards = [];
const dir = process.argv[2];
if (dir) fs.mkdirSync(path.join(dir,'script'),{recursive:true});

function verify(slots,type=33,extra={}) {
  const id = 150000000 + cards.length;
  const card = { id, name:'测试'+id, type, level:4, scale:3, race:1, attribute:1, atk:1800, def:1200,
    description:slots.map((s,i)=>assembler.generateEffectText(i,s)).join('\n'),
    effectStrings:assembler.getEffectStrings(slots), category:assembler.getCategoryMask(slots), ...extra };
  if (extra.pendulumEffect) card.effectStrings[15]=assembler.generatePendulumText(extra.pendulumEffect);
  const script = assembler.generateScript(card,slots);
  assert.doesNotMatch(script+' '+card.description,/undefined|NaN|\[object Object\]/);
  for (const [,i] of script.matchAll(/aux\.Stringid\(id,(\d+)\)/g)) assert.ok(card.effectStrings[i], script);
  if (dir) fs.writeFileSync(path.join(dir,'script','c'+id+'.lua'),script);
  cards.push(card);
  return script;
}
for (const r of EffectRecipes.recipes.values()) {
  for (const fxZone of r.locations || ['']) {
    for (const fxMode of ['target','resolve']) {
      const slot={action:r.id,fxZone,fxMode,fxCount:2,fxSet:'0x7e',fxCode:'12345678',fxValue:3,
        timing:'ignition_omit',countLimit:'hopt',cost:'none'};
      const script=verify([slot]);
      const {target}=EffectRecipes.config(slot);
      assert.equal(script.includes('EFFECT_FLAG_CARD_TARGET'),target);
      assert.equal(script.includes('Duel.SelectTarget('),target);
      assert.ok(script.includes('function s.op1('));
      assert.ok(script.includes(r.operation.split('(')[0]));
      if (target) assert.ok(script.includes('IsRelateToEffect'));
    }
  }
}
const slots=[{action:'choice_free'},{action:'fx_draw'},{action:'choice_draw_or_burn'},{action:'fx_remove'}];
const script=verify(slots);
for (const i of [0,1,2,3,4,5,6,7]) assert.ok(script.includes('aux.Stringid(id,'+i+')'));
const html=fs.readFileSync('src/web/public/index.html','utf8');
const options=id=>Array.from(html.split('id="'+id+'"')[1].split('</select>')[0].matchAll(/<option value="([^"]+)"/g),m=>m[1]);
for (const action of options('wizardAction')) {
  const passive=['immune_all','atk_boost','indestructable_battle','indestructable_effect','indestructable_both','cannot_target','lock_spsummon'].includes(action);
  verify([{action,subType:action==='atk_boost'?'atk_boost_1000':action,effectType:passive?'continuous':'ignition'}]);
}
for (const cost of options('wizardCost')) verify([{action:'fx_draw',cost}]);
for (const timing of options('wizardTiming')) if (!timing.startsWith('continuous_')) verify([{action:'fx_remove',timing}]);
for (const action of Object.keys(EffectRecipes.passives)) {
  verify([{effectType:'continuous',action,subType:action,timing:'continuous_summoned_faceup'}]);
}
for (const timing of Object.keys(EffectRecipes.events)) verify([{action:'fx_draw',timing,effectType:'trigger'}]);
for (const action of options('penAction')) {
  for (const timing of options('penTiming')) {
    for (const cost of options('penCost')) {
      if (action==='special_summon_self' && cost==='destroy_self') continue;
      const pendulumEffect={action,timing,cost,target:action==='destroy_target'?'target_field':'none',followup:'draw_one'};
      const script=verify([{action:'fx_draw'}],0x1000021,{pendulumEffect});
      assert.match(script,/ep:SetOperation\(s.opp\)/);
      assert.match(script,/function s.tgp/);
    }
  }
}
const filter=verify([{action:'fx_revive',fxAttr:'暗',fxRace:'龙',fxMaxAtk:'2000',fxMode:'resolve'}]);
assert.match(filter,/c:IsAttribute\(32\).*c:IsRace\(8192\).*c:GetAttack\(\)<=2000/);
const summon=verify([{action:'fx_draw',timing:'summon_both'}]);
assert.match(summon,/EVENT_SUMMON_SUCCESS[\s\S]*EVENT_SPSUMMON_SUCCESS/);
for (const [slot, mask] of [
  [{action:'fx_draw'}, 0x100],
  [{action:'fx_destroy'}, 0x3],
  [{action:'fx_destroy',fxZone:'monster'}, 0x2],
  [{action:'fx_destroy',fxZone:'back'}, 0x1],
  [{action:'fx_mill'}, 0x80],
  [{action:'fx_salvage'}, 0x410],
  [{action:'fx_discard'}, 0x40],
  [{action:'fx_revive'}, 0x40000],
  [{action:'fx_control'}, 0x1000],
  [{action:'fx_atk_up'}, 0x2000],
  [{action:'fx_damage'}, 0x400000],
  [{action:'gain_lp'}, 0x800000],
  [{effectType:'continuous',action:'pierce',subType:'pierce',timing:'continuous_faceup'}, 0x4000],
  [{effectType:'continuous',action:'no_fusion',subType:'no_fusion',timing:'continuous_faceup'}, 0x10000000],
  [{action:'negate_and_destroy'}, 0x80000003],
  [{action:'choice_free',choiceA:{action:'revive_grave'},choiceB:{action:'draw_cards'}}, 0x40000|0x100]
]) {
  verify([slot]);
  assert.equal(cards.at(-1).category, mask, JSON.stringify(slot));
}
for (const type of [65,8193,8388609,129,262146,131076,524290]) verify([{action:'fx_draw'}],type);
verify([{action:'fx_draw'}],0x1000021);
verify([{action:'fx_draw'}],0x4000021,{linkArrows:[1,3,5,7]});
verify([{action:'fx_draw'}],2);
const bytes=await cdb.buildMergedCdbBuffer(cards);
const db=new cdb.SQL.Database(bytes);
const rows=db.exec('SELECT id,level,def,atk,race,attribute,category,str1 FROM datas JOIN texts USING(id) ORDER BY id')[0].values;
assert.equal(rows.length,cards.length);
rows.forEach((row,i)=>{assert.equal(row[7],cards[i].effectStrings[0]);assert.equal(row[6],cards[i].category)});
assert.equal(rows.at(-3)[1],0x03030004);
assert.equal(rows.at(-2)[2],0xaa);
assert.deepEqual(rows.at(-1).slice(1,6),[0,0,0,0,0]);
const single=new cdb.SQL.Database(await cdb.buildCdbBuffer(cards[0],['独立提示']));
assert.equal(single.exec('select str1 from texts')[0].values[0][0],'独立提示');
if (dir) fs.writeFileSync(path.join(dir,'cards.cdb'),bytes);
console.log(EffectRecipes.recipes.size,'recipes,',cards.length,'scripts and SQLite rows OK');
