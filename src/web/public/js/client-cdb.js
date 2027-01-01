/**
 * 客户端 YGOPro / MDPro3 CDB (SQLite) 数据库构建与卡密冲突分析引擎
 * 使用 WebAssembly sql.js 直接在浏览器/WebView 内操作官方兼容的 .cdb 文件
 */
const TOKEN_ATTRIBUTES = ['地', '水', '炎', '风', '光', '暗', '神'];
const TOKEN_RACES = '战士 魔法师 天使 恶魔 不死 机械 水 炎 岩石 鸟兽 植物 昆虫 雷 龙 兽 兽战士 恐龙 鱼 海龙 爬虫 念动力 幻神兽 创造神 幻龙 电子界 幻想魔'.split(' ');

function tokenCardData(slot) {
  const preset = window.EffectRecipes?.tokenCard?.(slot);
  if (preset) return preset;
  const clamp = (value, min, max, fallback) => {
    const n = Number.parseInt(value, 10);
    return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  const atk = clamp(slot.fxValue, 0, 99999, 1000);
  const race = TOKEN_RACES.includes(slot.fxRace) ? slot.fxRace : '战士';
  const attr = TOKEN_ATTRIBUTES.includes(slot.fxAttr) ? slot.fxAttr : '地';
  return { atk, def: atk, level: clamp(slot.fxLevel, 1, 12, 1),
    race: 2 ** TOKEN_RACES.indexOf(race), attribute: 2 ** TOKEN_ATTRIBUTES.indexOf(attr) };
}

class ClientCDBManager {
  constructor() {
    this.SQL = null;
    // 已占用卡密索引表：Map<id, cardName>
    this.occupiedPasscodes = new Map();
    this.isPoolLoaded = false;
    this.poolSourceInfo = '未加载外部卡池';
  }

  async init() {
    if (this.SQL) return;
    if (typeof window.initSqlJs !== 'function') {
      throw new Error('WebAssembly sql.js 未正确加载');
    }
    this.SQL = await window.initSqlJs({
      locateFile: file => `./libs/${file}`
    });
  }

  /**
   * 为单张卡片生成完整的 .cdb 数据库二进制 Uint8Array
   */
  async buildCdbBuffer(cardData, effectStrings = cardData.effectStrings) {
    return this.buildMergedCdbBuffer([{ ...cardData, effectStrings }]);
  }

  /**
   * 为多张卡片生成统一合并的 .cdb 数据库二进制 Uint8Array (用于整套卡包工程与 MDPro3)
   */
  async buildMergedCdbBuffer(cardsList = []) {
    await this.init();
    const db = new this.SQL.Database();

    // 1. 创建 YGOPro datas 表
    db.run(`
      CREATE TABLE datas (
        id INTEGER PRIMARY KEY,
        ot INTEGER,
        alias INTEGER,
        setcode INTEGER,
        type INTEGER,
        atk INTEGER,
        def INTEGER,
        level INTEGER,
        race INTEGER,
        attribute INTEGER,
        category INTEGER
      )
    `);

    // 2. 创建 YGOPro texts 表
    db.run(`
      CREATE TABLE texts (
        id INTEGER PRIMARY KEY,
        name TEXT,
        desc TEXT,
        str1 TEXT, str2 TEXT, str3 TEXT, str4 TEXT,
        str5 TEXT, str6 TEXT, str7 TEXT, str8 TEXT,
        str9 TEXT, str10 TEXT, str11 TEXT, str12 TEXT,
        str13 TEXT, str14 TEXT, str15 TEXT, str16 TEXT
      )
    `);

    // 3. 循环插入卡片
    for (const cardData of cardsList) {
      if (!cardData) continue;
      const cardId = parseInt(cardData.id) || 100000001;

      const monster = !!(cardData.type & 1);
      const link = !!(cardData.type & 0x4000000);
      const arrows = [0, 0x80, 0x100, 0x20, 0x04, 0x02, 0x01, 0x08, 0x40];
      const markers = cardData.linkArrows?.reduce((mask, id) => mask | arrows[id], 0)
        ?? cardData.linkMarkers?.reduce((mask, bit) => mask | bit, 0) ?? cardData.def ?? 0;
      let levelCode = monster ? Number(cardData.level) & 0xff : 0;
      if (cardData.type & 0x1000000) {
        const scale = Number(cardData.scale) & 0xff;
        levelCode |= (scale << 24) | (scale << 16);
      }

      // 字段 setcode 计算：支持十六进制 0x... 与十进制整数
      let setcode = 0;
      if (cardData.setcode !== undefined && cardData.setcode !== null && cardData.setcode !== '') {
        setcode = typeof cardData.setcode === 'string' && cardData.setcode.startsWith('0x')
          ? parseInt(cardData.setcode, 16)
          : parseInt(cardData.setcode) || 0;
      }

      // 写入 datas
      db.run(
        `INSERT OR REPLACE INTO datas VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          cardId,
          3, // OCG + TCG
          cardData.alias ?? 0,
          setcode,
          cardData.type || 33,
          monster ? cardData.atk ?? 0 : 0,
          link ? markers : monster ? cardData.def ?? 0 : 0,
          levelCode,
          monster ? cardData.race || 1 : 0,
          monster ? cardData.attribute ?? 0 : 0,
          cardData.category ?? 0
        ]
      );

      // 处理灵摆与怪兽双描述 (支持日文 OCG 导出)
      const isJa = cardData.language === 'ja';
      const stripRuby = (s) => String(s || '').replace(/\[([^\[\]]*?)[\(（][^\(\)（）]*?[\)）]\]/g, '$1');
      let fullDesc = (isJa && cardData.jaDescription) ? cardData.jaDescription : (cardData.description || '');
      if (cardData.type & 16777216) {
        const pen = (isJa && cardData.jaPendulumDescription) 
          ? cardData.jaPendulumDescription 
          : (cardData.pendulumDescription || (typeof cardData.pendulumEffect === 'string' ? cardData.pendulumEffect : ''));
        if (pen && !fullDesc.includes('【ペンデュラム効果】') && !fullDesc.includes('【灵摆效果】')) {
          fullDesc = isJa
            ? `【ペンデュラム効果】\n${pen}\n【モンスター効果】\n${fullDesc}`
            : `【灵摆效果】\n${pen}\n【怪兽效果】\n${fullDesc}`;
        }
      }
      // CDB 文本不含注音排版标记，剥离 [漢字(ルビ)] 只保留汉字
      fullDesc = stripRuby(fullDesc);

      // 提取 str1 ~ str16
      const effectList = [...(cardData.effectStrings || [])];
      if ((cardData.type & 0x1000000) && cardData.pendulumEffect) {
        effectList[15] ||= cardData.pendulumDescription || '灵摆效果';
      }
      const strParams = [];
      for (let i = 0; i < 16; i++) {
        strParams.push(effectList[i] || '');
      }

      // 写入 texts
      db.run(
        `INSERT OR REPLACE INTO texts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [cardId, cardData.name || '', fullDesc, ...strParams]
      );

      // 衍生物行：若该卡有「特殊召唤衍生物」效果，按约定卡密（主卡 +1）补一条衍生物记录
      const tokenSlot = Array.isArray(cardData.effectSlots)
        ? cardData.effectSlots.find(slot => slot && slot.action === 'fx_token')
        : null;
      if (tokenSlot) {
        const tokenId = cardId + 1;
        const token = tokenCardData(tokenSlot);
        const baseName = cardData.name || '未命名卡片';
        db.run(
          `INSERT OR REPLACE INTO datas VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [tokenId, 3, 0, 0, 0x4011, token.atk, token.def, token.level & 0xff, token.race, token.attribute, 0x80000]
        );
        db.run(
          `INSERT OR REPLACE INTO texts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [tokenId, `${baseName} 衍生物`, `「${baseName}」的效果特殊召唤的衍生物。攻击力${token.atk}／守备力${token.def}`,
            ...Array(16).fill('')]
        );
      }
    }

    // 4. 导出二进制数据
    const binaryArray = db.export();
    db.close();

    return binaryArray;
  }

  /**
   * 读取并索引外部已有的 cards.cdb 文件二进制流 (支持本机 YGOPRO、MDPro3 或用户手动载入)
   */
  async loadCdbFromBuffer(buffer, sourceName = '外部卡池') {
    await this.init();
    try {
      const db = new this.SQL.Database(new Uint8Array(buffer));
      
      // 查询现存卡片 ID 与卡名
      const res = db.exec("SELECT id, name FROM texts WHERE id > 0");
      if (res && res.length > 0 && res[0].values) {
        let loadedCount = 0;
        for (const row of res[0].values) {
          const id = row[0];
          const name = row[1] || '未知卡片';
          this.occupiedPasscodes.set(Number(id), String(name));
          loadedCount++;
        }
        this.isPoolLoaded = true;
        this.poolSourceInfo = `${sourceName} (已索引 ${loadedCount} 张卡)`;
        console.log(`[CDBManager] 成功索引 ${loadedCount} 张卡片，来源: ${sourceName}`);
        db.close();
        return { success: true, count: loadedCount, source: sourceName };
      }
      db.close();
      return { success: false, error: '数据库中未找到有效卡片记录' };
    } catch (err) {
      console.error('[CDBManager] 无法解析 CDB 数据库:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * 实时检测卡密是否与原卡池或官方卡密发生碰撞
   */
  checkPasscodeConflict(passcode) {
    const id = parseInt(passcode);
    if (!id || isNaN(id) || id <= 0) {
      return { conflict: false };
    }

    // 1. 若外部卡池已载入，优先精确比对
    if (this.occupiedPasscodes.has(id)) {
      const existingName = this.occupiedPasscodes.get(id);
      return {
        conflict: true,
        source: 'local_pool',
        cardName: existingName,
        message: `卡密与原卡池卡片【${existingName}】(ID: ${id}) 冲突！进入游戏将导致原卡被覆盖`
      };
    }

    // 2. 若未载入外部卡池，根据官方 OCG/TCG 标准号段进行启发式预警
    if (id >= 10000 && id <= 99999999 && !this.isPoolLoaded) {
      return {
        conflict: false,
        warning: true,
        message: '提示：8位数字可能落在官方实卡编号区间内，建议载入本机 cards.cdb 比对或使用 9 位自制卡密'
      };
    }

    return { conflict: false };
  }

  /**
   * 自动分配一个未被任何原卡池或预设占用的绝对安全空闲卡密
   * @param {number} startId - 起始卡密
   * @param {Set<number>} [additionalAvoidSet] - 额外需要避开的已占用卡密集合（如其他 DIY 卡密）
   */
  suggestSafePasscode(startId = 100000001, additionalAvoidSet = null) {
    let candidate = parseInt(startId) || 100000001;
    if (candidate < 100000001) {
      candidate = 100000001;
    }
    // 寻找下一个完全未被原卡池或 DIY 集合占用的空闲 ID
    while (this.occupiedPasscodes.has(candidate) || (additionalAvoidSet && additionalAvoidSet.has(candidate))) {
      candidate++;
    }
    return candidate;
  }

  /**
   * 生成一个未被原卡池与 DIY 占用的随机安全卡密（默认 8 位官方编号，彻底排除已占用的 14,981 个原卡）
   */
  generateRandomSafePasscode(additionalAvoidSet = null) {
    let candidate;
    let attempts = 0;
    do {
      // 8 位正整数卡密: 10000000 ~ 99999999
      candidate = Math.floor(10000000 + Math.random() * 90000000);
      attempts++;
    } while ((this.occupiedPasscodes.has(candidate) || (additionalAvoidSet && additionalAvoidSet.has(candidate))) && attempts < 2000);

    if (attempts >= 2000) {
      // 若 8 位冲突严重，回退至 9 位专用安全区 (100000000+)
      candidate = this.suggestSafePasscode(100000001, additionalAvoidSet);
    }
    return candidate;
  }

  /**
   * 自动加载内置提炼的官方 YGOPro 14,981 张原卡密码与卡名表
   */
  async loadOfficialResources() {
    try {
      const resp = await fetch('./assets/yugioh/official-cardnames.json');
      if (resp.ok) {
        const namesMap = await resp.json();
        for (const id in namesMap) {
          this.occupiedPasscodes.set(Number(id), namesMap[id]);
        }
        this.isPoolLoaded = true;
        this.poolSourceInfo = `官方 YGOPro 原卡库 (已索引 ${this.occupiedPasscodes.size} 张卡)`;
        console.log(`[CDBManager] 已成功加载 ${this.occupiedPasscodes.size} 张官方实卡数据库黑名单`);
        return { success: true, count: this.occupiedPasscodes.size };
      }
    } catch (e) {
      console.warn('[CDBManager] 加载官方原卡库索引失败 (可能在独立环境运行):', e);
    }
    return { success: false };
  }
}

window.ClientCDBManager = ClientCDBManager;
