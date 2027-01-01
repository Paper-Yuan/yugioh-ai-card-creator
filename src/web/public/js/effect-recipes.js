// Each recipe owns its selection constraints, category, text and resolution.
window.EffectRecipes = (() => {
  const recipes = new Map();
  const passives = {
    direct_attack:['DIRECT_ATTACK','这张卡可以直接攻击','このカードは直接攻撃できる'],
    pierce:['PIERCE','这张卡攻击守备表示怪兽时给予贯通战斗伤害','守備表示モンスターへの攻撃時に貫通ダメージを与える'],
    extra_attack:['EXTRA_ATTACK','这张卡在每次战斗阶段可以追加攻击1次','このカードは１度のバトルフェイズ中にもう１度攻撃できる',1],
    extra_monster_attack:['EXTRA_ATTACK_MONSTER','这张卡可以追加攻击怪兽1次','モンスターに１回追加で攻撃できる',1],
    cannot_attack:['CANNOT_ATTACK','这张卡不能攻击','このカードは攻撃できない'],
    battle_protection:['CANNOT_BE_BATTLE_TARGET','这张卡不会成为攻击对象','このカードは攻撃対象にならない',1],
    fixed_position:['CANNOT_CHANGE_POSITION','这张卡不能变更表示形式','このカードは表示形式を変更できない'],
    no_fusion:['CANNOT_BE_FUSION_MATERIAL','不能作为融合素材','融合素材にできない',1],
    no_synchro:['CANNOT_BE_SYNCHRO_MATERIAL','不能作为同调素材','Ｓ素材にできない',1],
    no_xyz:['CANNOT_BE_XYZ_MATERIAL','不能作为超量素材','Ｘ素材にできない',1],
    no_link:['CANNOT_BE_LINK_MATERIAL','不能作为连接素材','リンク素材にできない',1]
  };
  const events = {
    flip:['EVENT_FLIP','这张卡反转','このカードがリバースした'],
    flip_summon:['EVENT_FLIP_SUMMON_SUCCESS','这张卡反转召唤成功','このカードが反転召喚した'],
    released:['EVENT_RELEASE','这张卡被解放','このカードがリリースされた'],
    material:['EVENT_BE_MATERIAL','这张卡成为召唤素材','このカードが召喚素材になった'],
    leave:['EVENT_LEAVE_FIELD','这张卡从场上离开','このカードがフィールドから離れた'],
    attacked:['EVENT_BE_BATTLE_TARGET','这张卡成为攻击对象','このカードが攻撃対象に選択された'],
    attacking:['EVENT_ATTACK_ANNOUNCE','这张卡攻击宣言','このカードが攻撃宣言した'],
    standby:['EVENT_PHASE+PHASE_STANDBY','自己准备阶段','自分スタンバイフェイズ',true],
    end:['EVENT_PHASE+PHASE_END','自己结束阶段','自分エンドフェイズ',true],
    opponent_end:['EVENT_PHASE+PHASE_END','对方结束阶段','相手エンドフェイズ',true]
  };
  const attributes = ['地','水','炎','风','光','暗','神'];
  const races = '战士 魔法师 天使 恶魔 不死 机械 水 炎 岩石 鸟兽 植物 昆虫 雷 龙 兽 兽战士 恐龙 鱼 海龙 爬虫 念动力 幻神兽 创造神 幻龙 电子界 幻想魔'.split(' ');
  function trait(slot) {
    const attr=attributes.includes(slot.fxAttr)?slot.fxAttr:'';
    const race=races.includes(slot.fxRace)?slot.fxRace:'';
    const maxAtk=slot.fxMaxAtk!=='' && Number.isInteger(Number(slot.fxMaxAtk)) ? Math.max(0,Math.min(99999,Number(slot.fxMaxAtk))) : null;
    return {attr,race,maxAtk};
  }
  const add = (id, group, zh, ja, category, options) =>
    recipes.set(id, { id, group, zh, ja, category, ...options });
  const special = (id, group, zh, ja, category, hint, extra = {}) =>
    add(id, group, zh, ja, category, { hint, ...extra });
  const zones = {
    field: ['场上', 'フィールド', 'LOCATION_ONFIELD'],
    monster: ['怪兽区域', 'モンスターゾーン', 'LOCATION_MZONE'],
    back: ['魔法与陷阱区域', '魔法＆罠ゾーン', 'LOCATION_SZONE'],
    grave: ['墓地', '墓地', 'LOCATION_GRAVE'],
    removed: ['除外状态', '除外状態', 'LOCATION_REMOVED'],
    deck: ['卡组', 'デッキ', 'LOCATION_DECK'],
    hand: ['手卡', '手札', 'LOCATION_HAND']
  };
  const sides = { self: ['自己','自分'], opponent: ['对方','相手'], both: ['双方','お互い'] };
  const types = { any: ['卡','カード'], monster: ['怪兽','モンスター','TYPE_MONSTER'],
    spell: ['魔法卡','魔法カード','TYPE_SPELL'], trap: ['陷阱卡','罠カード','TYPE_TRAP'],
    effect: ['效果怪兽','効果モンスター','TYPE_EFFECT'], normal: ['通常怪兽','通常モンスター','TYPE_NORMAL'],
    tuner: ['调整怪兽','チューナー','TYPE_TUNER'], fusion: ['融合怪兽','融合モンスター','TYPE_FUSION'],
    synchro: ['同调怪兽','Ｓモンスター','TYPE_SYNCHRO'], xyz: ['超量怪兽','Ｘモンスター','TYPE_XYZ'],
    pendulum: ['灵摆怪兽','Ｐモンスター','TYPE_PENDULUM'], link: ['连接怪兽','リンクモンスター','TYPE_LINK'] };
  const publicZones = ['field','monster','back','grave','removed'];
  const move = (id, zh, ja, cat, hint, filter, operation, locations, extra = {}) =>
    add(id, '移动与回收', zh, ja, cat, { hint, filter, operation, locations, ...extra });
  move('fx_destroy','破坏','破壊する','DESTROY','DESTROY','c:IsDestructable()','Duel.Destroy(g,REASON_EFFECT)',publicZones.slice(0,3));
  for (const [id,zh,ja,seq] of [['shuffle','洗回卡组','デッキに戻してシャッフルする','SHUFFLE'],['top','放回卡组最上方','デッキの一番上に戻す','TOP'],['bottom','放回卡组最下方','デッキの一番下に戻す','BOTTOM']]) {
    move('fx_'+id,zh,ja,'TODECK','TODECK','c:IsAbleToDeck()',`Duel.SendtoDeck(g,nil,SEQ_DECK${seq},REASON_EFFECT)`,[...publicZones,'hand']);
  }
  move('fx_return','回到手卡','手札に戻す','TOHAND','RTOHAND','c:IsAbleToHand()','Duel.SendtoHand(g,nil,REASON_EFFECT)',publicZones);
  move('fx_salvage','从墓地回收','墓地から手札に加える','TOHAND','RTOHAND','c:IsAbleToHand()','Duel.SendtoHand(g,nil,REASON_EFFECT)',['grave'],{side:'self',verb:['加入手卡','手札に加える']});
  move('fx_grave','送去墓地','墓地へ送る','TOGRAVE','TOGRAVE','c:IsAbleToGrave()','Duel.SendtoGrave(g,REASON_EFFECT)',['field','monster','back','removed','deck','hand']);
  for (const down of [false,true]) {
    const pos = down ? 'POS_FACEDOWN' : 'POS_FACEUP';
    move(down?'fx_hidden':'fx_remove',down?'里侧除外':'表侧除外',down?'裏側で除外する':'表側で除外する','REMOVE','REMOVE',
      `c:IsAbleToRemove(tp,${pos},REASON_EFFECT)`,`Duel.Remove(g,${pos},REASON_EFFECT)`,['field','monster','back','grave','deck','hand']);
  }
  move('fx_revive','特殊召唤','特殊召喚する','SPECIAL_SUMMON','SPSUMMON','c:IsCanBeSpecialSummoned(e,0,tp,false,false)',
    'Duel.SpecialSummon(g,0,tp,tp,false,false,POS_FACEUP)',['grave','removed','hand','deck'],{one:true,monster:true,space:true,side:'self'});
  const monster = (id,zh,ja,category,hint,filter,operation,extra={}) => add(id,'怪兽干预',zh,ja,category,
    {hint,filter,operation,locations:['monster'],monster:true,one:true,...extra});
  monster('fx_control','取得控制权直到结束阶段','エンドフェイズまでコントロールを得る','CONTROL','CONTROL',
    'c:IsControlerCanBeChanged()','Duel.GetControl(g,tp,PHASE_END,1)',{space:true,opponent:true});
  monster('fx_set','变成里侧守备表示','裏側守備表示にする','POSITION','POSCHANGE','c:IsFaceup() and c:IsCanTurnSet()','Duel.ChangePosition(g,POS_FACEDOWN_DEFENSE)');
  for (const [pos,zh,ja] of [['ATTACK','攻击','攻撃'],['DEFENSE','守备','守備']]) {
    monster('fx_'+pos.toLowerCase(),`变成表侧${zh}表示`,`表側${ja}表示にする`,'POSITION','POSCHANGE',
      `not c:IsPosition(POS_FACEUP_${pos}) and c:IsCanChangePosition()`,`Duel.ChangePosition(g,POS_FACEUP_${pos})`);
  }
  for (const [key,zh,ja,code,category] of [['atk','攻击力','攻撃力','ATTACK','ATKCHANGE'],['def','守备力','守備力','DEFENSE','DEFCHANGE'],['level','等级','レベル','LEVEL','']]) {
    for (const [mode,vz,vj,sign] of [['up','上升','アップする',1],['down','下降','ダウンする',-1],['set','变成','になる',1]]) {
      const effect = mode==='set' ? (key==='level'?'CHANGE_LEVEL':'SET_'+code+'_FINAL') : 'UPDATE_'+code;
      monster('fx_'+key+'_'+mode,zh+vz+'{n}直到回合结束', 'ターン終了時まで'+ja+'が{n}'+vj, category,'FACEUP',
        'c:IsFaceup()'+(key==='def'?' and not c:IsType(TYPE_LINK)':key==='level'?' and c:IsLevelAbove(1)':''),
        `local tc=g:GetFirst()
  if not tc:IsFaceup() or tc:IsImmuneToEffect(e) then return end
  local mod=Effect.CreateEffect(e:GetHandler())
  mod:SetType(EFFECT_TYPE_SINGLE)
  mod:SetCode(EFFECT_${effect})
  mod:SetValue(${sign<0?'-':''}{n})
  mod:SetReset(RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_END)
  tc:RegisterEffect(mod)`,{value:key==='level'?1:500,max:key==='level'?12:99999});
    }
  }
  const player = (id,zh,ja,category,value,max,check,operation) => add(id,'玩家与资源',zh,ja,category,{value,max,check,operation,player:true});
  player('fx_draw','抽{n}张卡','{n}枚ドローする','DRAW',1,20,'Duel.IsPlayerCanDraw(p,n)','Duel.Draw(p,n,REASON_EFFECT)');
  player('gain_lp','回复{n}点基本分','{n}ＬＰ回復する','RECOVER',1000,99999,'true','Duel.Recover(p,n,REASON_EFFECT)');
  player('fx_damage','受到{n}点伤害','{n}ダメージを受ける','DAMAGE',1000,99999,'true','Duel.Damage(p,n,REASON_EFFECT)');
  player('fx_mill','从卡组上方送{n}张卡去墓地','デッキの上から{n}枚を墓地へ送る','DECKDES',3,60,'Duel.IsPlayerCanDiscardDeck(p,n)','Duel.DiscardDeck(p,n,REASON_EFFECT)');
  player('fx_discard','自行选择丢弃{n}张手卡','手札を{n}枚選んで捨てる','HANDES',1,20,'Duel.IsExistingMatchingCard(function(c) return c:IsDiscardable(REASON_EFFECT) end,p,LOCATION_HAND,0,n,nil)','Duel.DiscardHand(p,function(c) return c:IsDiscardable(REASON_EFFECT) end,n,n,REASON_EFFECT+REASON_DISCARD)');
  special('fx_token','召唤与素材','特殊召唤{n}只衍生物','{n}体のトークンを特殊召喚する','TOKEN','SPSUMMON',{one:false,value:1000,max:99999,locations:[]});
  special('fx_counter','召唤与素材','给场上怪兽放置{n}个指示物','モンスターに{n}個のカウンターを置く','COUNTER','COUNTER',{locations:['monster','field']});
  special('fx_overlay','召唤与素材','把卡作为超量素材','カードをエクシーズ素材とする','', 'XMATERIAL',{hint:'XMATERIAL',locations:['field','monster','back','grave','removed','deck','hand']});
  const number = (x, fallback, max) => Math.max(1,Math.min(max,Number.parseInt(x,10)||fallback));
  const tokenAttr = slot => attributes.includes(slot.fxAttr) ? slot.fxAttr : '地';
  const tokenRace = slot => races.includes(slot.fxRace) ? slot.fxRace : '战士';
  const tokenLevel = slot => Math.max(1,Math.min(12,Number.parseInt(slot.fxLevel,10)||1));
  const tokenValue = slot => { const v=Number.parseInt(slot.fxValue,10); return Number.isInteger(v)?Math.max(0,Math.min(99999,v)):1000; };
  const counterType = slot => {
    const v=String(slot.fxCounter??'0x1').trim();
    if (!/^(?:0x[\da-f]{1,7}|\d{1,9})$/i.test(v)) return 1;
    const n=Number(v);
    return Number.isInteger(n)&&n>=1&&n<=0xfffffff?n:1;
  };
  function tokenCard(slot) {
    return { atk:tokenValue(slot), def:tokenValue(slot), level:tokenLevel(slot),
      race:2**races.indexOf(tokenRace(slot)), attribute:2**attributes.indexOf(tokenAttr(slot)) };
  }
  function config(slot) {
    const r=recipes.get(slot.action);
    if (!r) return null;
    const zone=r.locations?.includes(slot.fxZone)?slot.fxZone:r.locations?.[0];
    if (r.id==='fx_token') {
      return {r,zone:'',side:'self',target:false,type:'any',value:tokenValue(slot),count:number(slot.fxCount,1,6),code:0,set:0};
    }
    if (r.id==='fx_counter') {
      const side=Object.hasOwn(sides,slot.fxSide)?slot.fxSide:'both';
      return {r,zone:zone||'monster',side,target:slot.fxMode!=='resolve',type:'any',value:0,
        count:number(slot.fxCount,1,10),code:0,set:0,ct:counterType(slot)};
    }
    const hidden=['deck','hand'].includes(zone);
    const side=hidden?'self':r.opponent?'opponent':Object.hasOwn(sides,slot.fxSide)&&(!r.player||slot.fxSide!=='both')?slot.fxSide:r.side||(r.id==='fx_damage'||!r.player?'opponent':'self');
    const target=r.id==='fx_overlay'?true:!r.player&&!hidden&&slot.fxMode!=='resolve';
    const type=r.monster?'monster':Object.hasOwn(types,slot.fxType)?slot.fxType:'any';
    const value=number(slot.fxValue,r.value||1,r.max||1);
    const count=r.one?1:number(slot.fxCount,1,10);
    const code=number(slot.fxCode,1,999999999);
    const set=/^(?:0x[\da-f]{1,4}|\d{1,5})$/i.test(slot.fxSet)&&Number(slot.fxSet)<=65535?Number(slot.fxSet):0;
    return {r,zone,side,target,type,value,count,code:slot.fxCode>0?code:0,set};
  }

  function text(slot,ja=false) {
    const {r,zone,side,target,type,value,count,code,set}=config(slot);
    const i=ja?1:0;
    const who=sides[side][i];
    if (r.id==='fx_token') {
      const face=`${tokenRace(slot)}族·${tokenAttr(slot)}属性·等级${tokenLevel(slot)}`;
      const faceJa=`${tokenRace(slot)}族・${tokenAttr(slot)}属性・レベル${tokenLevel(slot)}`;
      return {target:'',action:ja
        ? `自分フィールドに「トークン」${count}体（${faceJa}・攻撃力・守備力${value}）を特殊召喚する。`
        : `在自己场上把${count}只「衍生物」（${face}·攻击力·守备力${value}）特殊召唤。`};
    }
    if (r.id==='fx_counter') {
      const ct=config(slot).ct;
      return {
        target:target?(ja?`${who}フィールドの表側表示モンスター1体を対象として発動できる。`:`以${who}场上1只表侧表示怪兽为对象才能发动。`):'',
        action:ja
          ? (target?`そのモンスターにカウンターを${count}個置く。`:`${who}フィールドの表側表示モンスター1体にカウンターを${count}個置く。`)
          : (target?`给那只怪兽放置${count}个指示物（0x${ct.toString(16)}）。`:`给${who}场上的1只表侧表示怪兽放置${count}个指示物（0x${ct.toString(16)}）。`)
      };
    }
    if (r.id==='fx_overlay') {
      const {attr,race,maxAtk}=trait(slot);
      const filter=[attr?attr+'属性':'',race?race+'族':'',maxAtk!==null?(ja?'攻撃力':'攻击力')+maxAtk+'以下':'',code?'No.'+code:'',set?(ja?'シリーズ':'系列')+'0x'+set.toString(16):''].filter(Boolean).join(' ');
      const item=ja?`${who}の${zones[zone][i]}の${filter}${types[type][i]}${count}枚`:
        `${who}${zones[zone][i]}的${count}张${filter}${types[type][i]}`;
      return {
        target:ja?'フィールドの表側表示のエクシーズモンスター1体を対象として発動できる。':'以场上1只表侧表示的超量怪兽为对象才能发动。',
        action:ja?`${item}をそのモンスターの下に重ねてエクシーズ素材とする。`:`把${item}重叠在那只怪兽下面作为超量素材。`
      };
    }
    const verb=(r.verb?.[i]||[r.zh,r.ja][i]).replace('{n}',value);
    if (r.player) return {target:'',action:who+(ja?'は':'')+verb+'。'};
    const {attr,race,maxAtk}=trait(slot);
    const filter=[attr?attr+'属性':'',race?race+'族':'',maxAtk!==null?(ja?'攻撃力':'攻击力')+maxAtk+'以下':'',code?'No.'+code:'',set?(ja?'シリーズ':'系列')+'0x'+set.toString(16):''].filter(Boolean).join(' ');
    const item=ja?`${who}の${zones[zone][i]}の${filter}${types[type][i]}${count}枚`:
      `${who}${zones[zone][i]}的${count}张${filter}${types[type][i]}`;
    return {
      target:target?(ja?item+'を対象として発動できる。':'以'+item+'为对象才能发动。'):'',
      action:(target?(ja?'そのカードを':'将那些卡'):(ja?item+'を選んで':'选'+item+'，'))+verb+'。'
    };
  }

  function tokenLogic(idx, slot) {
    const {value,count}=config(slot);
    const attr='ATTRIBUTE_'+({地:'EARTH',水:'WATER',炎:'FIRE',风:'WIND',光:'LIGHT',暗:'DARK',神:'DIVINE'})[tokenAttr(slot)];
    const race=2**races.indexOf(tokenRace(slot));
    const level=tokenLevel(slot);
    const summon=`Duel.IsPlayerCanSpecialSummonMonster(tp,id+1,0,TYPES_TOKEN_MONSTER,${value},${value},${level},${race},${attr})`;
    return [
      `function s.tg${idx}(e,tp,eg,ep,ev,re,r,rp,chk)`,
      `  if chk==0 then return Duel.GetLocationCount(tp,LOCATION_MZONE)>=${count}`,
      `    and ${summon} end`,
      `  Duel.SetOperationInfo(0,CATEGORY_TOKEN,nil,${count},tp,0)`,
      `  Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,${count},tp,0)`,
      `end`,
      `function s.op${idx}(e,tp,eg,ep,ev,re,r,rp)`,
      `  local ft=Duel.GetLocationCount(tp,LOCATION_MZONE)`,
      `  if ft<=0 then return end`,
      `  if Duel.IsPlayerAffectedByEffect(tp,59822133) then ft=1 end`,
      `  if not (${summon}) then return end`,
      `  local n=math.min(${count},ft)`,
      `  for i=1,n do`,
      `    local token=Duel.CreateToken(tp,id+1)`,
      `    Duel.SpecialSummonStep(token,0,tp,tp,false,false,POS_FACEUP)`,
      `  end`,
      `  Duel.SpecialSummonComplete()`
    ];
  }

  function counterLogic(idx, slot) {
    const {zone,side,target,count,ct}=config(slot);
    const loc=zones[zone][2];
    const own=side==='opponent'?'0':loc;
    const opp=side==='self'?'0':loc;
    const f='s.pick'+idx;
    const controller=side==='both'?'':`chkc:IsControler(${side==='self'?'tp':'1-tp'}) and `;
    const lines=[`function ${f}(c)`,`  return c:IsFaceup() and c:IsCanAddCounter(${ct},${count})`,'end',
      `function s.tg${idx}(e,tp,eg,ep,ev,re,r,rp,chk,chkc)`,
      target?`  if chkc then return chkc:IsLocation(${loc}) and ${controller}${f}(chkc) end`:'  if chkc then return false end',
      `  if chk==0 then return Duel.IsExisting${target?'Target':'MatchingCard'}(${f},tp,${own},${opp},1,nil) end`,
      '  Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_COUNTER)',
      target?`  local g=Duel.SelectTarget(tp,${f},tp,${own},${opp},1,1,nil)`:`  local g=Duel.SelectMatchingCard(tp,${f},tp,${own},${opp},1,1,nil)`,
      `  Duel.SetOperationInfo(0,CATEGORY_COUNTER,g,1,0,${ct})`,'end',
      `function s.op${idx}(e,tp,eg,ep,ev,re,r,rp)`];
    if (target) {
      lines.push('  local tc=Duel.GetFirstTarget()','  if not tc or not tc:IsRelateToEffect(e) or not tc:IsFaceup() then return end',
        `  if tc:IsCanAddCounter(${ct},${count}) then tc:AddCounter(${ct},${count}) end`);
    } else {
      lines.push(`  local g=Duel.GetMatchingGroup(${f},tp,${own},${opp},nil)`,'  if #g==0 then return end',
        '  Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_COUNTER)','  local sg=g:Select(tp,1,1,nil)',
        `  if #sg>0 then sg:GetFirst():AddCounter(${ct},${count}) end`);
    }
    return lines;
  }

  function overlayLogic(idx, slot) {
    const {zone,side,type,count,code,set}=config(slot);
    const loc=zones[zone][2];
    const own=side==='opponent'?'0':loc;
    const opp=side==='self'?'0':loc;
    const f='s.pick'+idx;
    const x='s.xpick'+idx;
    const spec=[];
    if (zone==='removed') spec.push('c:IsFaceup()');
    if (types[type][2]) spec.push('c:IsType('+types[type][2]+')');
    const {attr,race,maxAtk}=trait(slot);
    if (attr) spec.push('c:IsAttribute('+(2**attributes.indexOf(attr))+')');
    if (race) spec.push('c:IsRace('+(2**races.indexOf(race))+')');
    if (maxAtk!==null) spec.push('c:IsType(TYPE_MONSTER) and c:GetAttack()>=0 and c:GetAttack()<='+maxAtk);
    if (code) spec.push('c:IsCode('+code+')');
    if (set) spec.push('c:IsSetCard('+set+')');
    if ((attr||race||maxAtk!==null||code||set||type!=='any') && ['field','monster','back'].includes(zone)) spec.push('c:IsFaceup()');
    spec.push('c:IsCanOverlay()');
    return [
      `function ${f}(c)`,'  return '+spec.join(' and '),'end',
      `function ${x}(c)`,'  return c:IsFaceup() and c:IsType(TYPE_XYZ)','end',
      `function s.tg${idx}(e,tp,eg,ep,ev,re,r,rp,chk,chkc)`,
      `  if chkc then return chkc:IsLocation(LOCATION_MZONE) and ${x}(chkc) end`,
      `  if chk==0 then return Duel.IsExistingTarget(${x},tp,LOCATION_MZONE,LOCATION_MZONE,1,nil)`,
      `    and Duel.IsExistingMatchingCard(${f},tp,${own},${opp},${count},nil) end`,
      '  Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_TARGET)',
      `  local g=Duel.SelectTarget(tp,${x},tp,LOCATION_MZONE,LOCATION_MZONE,1,1,nil)`,
      `  Duel.SetOperationInfo(0,CATEGORY_LEAVE_GRAVE,g,${count},0,0)`,
      'end',
      `function s.op${idx}(e,tp,eg,ep,ev,re,r,rp)`,
      '  local tc=Duel.GetFirstTarget()',
      '  if not tc or not tc:IsRelateToEffect(e) or not tc:IsFaceup() or not tc:IsType(TYPE_XYZ) then return end',
      '  Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_XMATERIAL)',
      `  local g=Duel.SelectMatchingCard(tp,${f},tp,${own},${opp},${count},${count},nil)`,
      '  if #g>0 then Duel.Overlay(tc,g) end'
    ];
  }

  function logic(idx,slot) {
    const {r,zone,side,target,type,value,count,code,set}=config(slot);
    if (r.id==='fx_token') return tokenLogic(idx,slot);
    if (r.id==='fx_counter') return counterLogic(idx,slot);
    if (r.id==='fx_overlay') return overlayLogic(idx,slot);
    const tg=`function s.tg${idx}(e,tp,eg,ep,ev,re,r,rp,chk,chkc)`;
    const op=`function s.op${idx}(e,tp,eg,ep,ev,re,r,rp)`;
    const cat='CATEGORY_'+r.category;
    if (r.player) {
      const vars=`  local p,n=${side==='self'?'tp':'1-tp'},${value}`;
      const info=['HANDES','DECKDES'].includes(r.category)?'nil,n,p,0':'nil,0,p,n';
      return [tg,vars,'  if chkc then return false end',`  if chk==0 then return ${r.check} end`,
        `  Duel.SetOperationInfo(0,${cat},${info})`,'end',op,vars,
        `  if not (${r.check}) then return end`,`  if ${r.operation}==0 then return end`];
    }
    const loc=zones[zone][2];
    const own=side==='opponent'?'0':loc;
    const opp=side==='self'?'0':loc;
    const f='s.pick'+idx;
    const spec=[r.filter];
    if (zone==='removed') spec.push('c:IsFaceup()');
    if (types[type][2]) spec.push('c:IsType('+types[type][2]+')');
    const {attr,race,maxAtk}=trait(slot);
    if (attr) spec.push('c:IsAttribute('+(2**attributes.indexOf(attr))+')');
    if (race) spec.push('c:IsRace('+(2**races.indexOf(race))+')');
    if (maxAtk!==null) spec.push('c:IsType(TYPE_MONSTER) and c:GetAttack()>=0 and c:GetAttack()<='+maxAtk);
    if (code) spec.push('c:IsCode('+code+')');
    if (set) spec.push('c:IsSetCard('+set+')');
    if ((attr||race||maxAtk!==null||code||set||type!=='any') && ['field','monster','back'].includes(zone)) spec.push('c:IsFaceup()');
    const args=`${f},tp,${own},${opp},${count}`;
    const space=r.space?'Duel.GetLocationCount(tp,LOCATION_MZONE)>0 and ':'';
    const pick=[`  Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_${r.hint})`,
      `  local g=Duel.Select${target?'Target':'MatchingCard'}(tp,${args},${count},nil,e,tp)`];
    const lines=[`function ${f}(c,e,tp)`, '  return '+spec.join(' and '),'end',tg,
      target?`  if chkc then return chkc:IsLocation(${loc}) and ${side==='both'?'':`chkc:IsControler(${side==='self'?'tp':'1-tp'}) and `}${f}(chkc,e,tp) end`:'  if chkc then return false end',
      `  if chk==0 then return ${space}Duel.IsExisting${target?'Target':'MatchingCard'}(${args},nil,e,tp) end`];
    if (target) lines.push(...pick);
    if (r.category) lines.push(`  Duel.SetOperationInfo(0,${cat},${target?'g':'nil'},${count},${side==='both'?'PLAYER_ALL':side==='self'?'tp':'1-tp'},${loc})`);
    lines.push('end',op);
    if (r.space) lines.push('  if Duel.GetLocationCount(tp,LOCATION_MZONE)<=0 then return end');
    if (target) lines.push('  local targets=Duel.GetChainInfo(0,CHAININFO_TARGET_CARDS)',
      '  if not targets then return end','  local g=targets:Filter(Card.IsRelateToEffect,nil,e)','  if #g==0 then return end');
    else lines.push(`  if not Duel.IsExistingMatchingCard(${args},nil,e,tp) then return end`,...pick,`  if #g<${count} then return end`);
    if (r.space && target) lines.push(`  if not ${f}(g:GetFirst(),e,tp) then return end`);
    lines.push('  '+(r.operation.startsWith('Duel.')?'if '+r.operation+'==0 then return end':r.operation.replace('{n}',value)));
    return lines;
  }

  function install() {
    const select=document.getElementById('wizardAction');
    if (!select) return;
    const timing=document.getElementById('wizardTiming');
    const triggers=document.createElement('optgroup');
    triggers.label='反转、离场、战斗与阶段';
    for (const [key,entry] of Object.entries(events)) triggers.append(new Option(entry[1],key));
    timing.append(triggers);
    const passive=document.createElement('optgroup');
    passive.label='永续 · 战斗与素材限制';
    for (const [key,entry] of Object.entries(passives)) passive.append(new Option(entry[1],key));
    select.append(passive);
    const groups=new Map();
    for (const r of recipes.values()) {
      if (!groups.has(r.group)) {
        const group=document.createElement('optgroup');
        group.label=r.group+' · 可自定义';
        groups.set(r.group,group);
        select.append(group);
      }
      groups.get(r.group).append(new Option(r.zh.replace('{n}','N'),r.id));
    }
  }
  function render(slot) {
    const panel=document.getElementById('recipeOptions');
    if (!panel) return;
    panel.replaceChildren();
    const cfg=config(slot);
    panel.hidden=!cfg;
    document.getElementById('wizardTarget').closest('.input-field').hidden=!!cfg;
    if (!cfg) return;
    const {r,zone,side,type,value,count,target}=cfg;
    function field(name,label,current,options,max,min=1) {
      const wrap=document.createElement('label');
      wrap.className='input-field';
      wrap.textContent=label;
      const el=document.createElement(options?'select':'input');
      if (options) for (const [id,name] of Object.entries(options)) el.append(new Option(name,id));
      else if (max) { el.type='number'; el.min=min; el.max=max; }
      else { el.placeholder=name==='fxCounter'?'如 0x1':'如 0x7e'; el.maxLength=name==='fxCounter'?10:6; }
      el.value=current;
      el.id=name;
      el.onchange=()=>{
        if (max && el.value) el.value=Math.max(Number(el.min),Math.min(max,Math.floor(Number(el.value))));
        if (name==='fxSet' && el.value && (!/^(0x[\da-f]{1,4}|\d{1,5})$/i.test(el.value)||Number(el.value)>65535)) {
          el.value='';
          showNotification('系列码应为 1 至 65535 的整数，可用十六进制');
        }
        if (name==='fxCounter' && el.value.trim() && (!/^(?:0x[\da-f]{1,7}|\d{1,9})$/i.test(el.value.trim())||Number(el.value)<1||Number(el.value)>0xfffffff)) {
          el.value='';
          showNotification('指示物类型应为 1 至 0xFFFFFFF 的整数，可用十六进制');
        }
        onWizardFieldChanged(name,el.value);
        if (name==='fxType') {
          if (['spell','trap'].includes(el.value)) {
            delete slot.fxRace;
            delete slot.fxAttr;
            delete slot.fxMaxAtk;
            onWizardFieldChanged(name,el.value);
          }
        }
        if (name==='fxZone'||name==='fxType') render(slot);
      };
      wrap.append(el);
      panel.append(wrap);
    }
    const labels=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,obj[k][0]]));
    const pick=items=>Object.fromEntries(items.map(v=>[v,v]));
    const choices=items=>Object.fromEntries([['','不限'],...items.map(v=>[v,v])]);
    const note=msg=>{
      const small=document.createElement('small');
      small.style.gridColumn='1 / -1';
      small.textContent=msg;
      panel.append(small);
    };
    const hidden=['deck','hand'].includes(zone);
    if (r.id==='fx_token') {
      field('fxCount','衍生物数量（1–6）',count,null,6);
      field('fxValue','攻击力·守备力（0–99999）',value,null,99999,0);
      field('fxLevel','等级（1–12）',tokenLevel(slot),null,12);
      field('fxAttr','属性',tokenAttr(slot),pick(attributes));
      field('fxRace','种族',tokenRace(slot),pick(races));
      note('导出 cards.cdb 时会同时写入该衍生物（卡密为本卡 +1，卡名为「本卡名 衍生物」）。');
      return;
    }
    if (r.id==='fx_counter') {
      field('fxZone','选择区域',zone,labels(zones,r.locations));
      field('fxSide','适用方',side,labels(sides,Object.keys(sides)));
      field('fxMode','选择时点',target?'target':'resolve',{target:'发动时取对象',resolve:'处理时选择（不取对象）'});
      field('fxCount','放置数量（1–10）',count,null,10);
      field('fxCounter','指示物类型（1–0xFFFFFFF）',slot.fxCounter??'0x1');
      return;
    }
    if (r.id==='fx_overlay') {
      field('fxZone','选择区域',zone,labels(zones,r.locations));
      if (!hidden) field('fxSide','适用方',side,labels(sides,Object.keys(sides)));
      field('fxCount','素材数量（1–10）',count,null,10);
      field('fxType','卡片种类',type,labels(types,Object.keys(types)));
      if (!['spell','trap'].includes(type)) {
        field('fxAttr','属性',slot.fxAttr||'',choices(attributes));
        field('fxRace','种族',slot.fxRace||'',choices(races));
        field('fxMaxAtk','攻击力上限（可留空）',slot.fxMaxAtk??'',null,99999,0);
      }
      field('fxCode','限定卡密（可留空）',slot.fxCode||'',null,999999999);
      field('fxSet','限定系列码（可留空）',slot.fxSet||'');
      note('以场上 1 只表侧表示的超量怪兽为对象，把选到的卡重叠在它下面作为超量素材。');
      return;
    }
    if (!r.player) field('fxZone','选择区域',zone,labels(zones,r.locations));
    if (!hidden&&!r.opponent) field('fxSide','适用方',side,labels(sides,r.player?['self','opponent']:Object.keys(sides)));
    if (!r.player) {
      if (!hidden) field('fxMode','选择时点',target?'target':'resolve',{target:'发动时取对象',resolve:'处理时选择（不取对象）'});
      if (!r.monster) field('fxType','卡片种类',type,labels(types,Object.keys(types)));
      if (!r.one) field('fxCount','选择数量（1–10）',count,null,10);
      if (r.monster || !['spell','trap'].includes(type)) {
        field('fxAttr','属性',slot.fxAttr||'',choices(attributes));
        field('fxRace','种族',slot.fxRace||'',choices(races));
        field('fxMaxAtk','攻击力上限（可留空）',slot.fxMaxAtk??'',null,99999,0);
      }
      field('fxCode','限定卡密（可留空）',slot.fxCode||'',null,999999999);
      field('fxSet','限定系列码（可留空）',slot.fxSet||'');
    }
    if (r.value) field('fxValue','数值（1–'+r.max+'）',value,null,r.max);
    if (!r.player) note(hidden?'手卡和卡组只从自己一侧在处理时选择。':'限定种类、系列或卡密时只选场上表侧卡。除外区只选表侧卡。');
  }
  if (typeof document!=='undefined') install();
  return {recipes,passives,events,config,text,logic,render,tokenCard};
})();
