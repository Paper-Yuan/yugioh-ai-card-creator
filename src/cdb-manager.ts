import initSqlJs, { Database } from 'sql.js';
import { CardData, CardType } from './types.js';
import { readFile, writeFile } from 'fs/promises';

/**
 * 系列码：前端存 '0x7f01' 形式的十六进制字符串，也接受十进制数字。
 * 与 client-cdb.js 的解析口径一致。
 */
export function toSetcodeNumber(raw: CardData['setcode']): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  return /^0x/i.test(raw) ? parseInt(raw, 16) || 0 : parseInt(raw, 10) || 0;
}

export class CDBManager {
  private db: Database | null = null;
  private static sqlInstance: any = null; // 单例 SQL.js 实例

  // 优化：复用 SQL.js 实例，减少重复初始化开销
  private static async getSqlInstance() {
    if (!CDBManager.sqlInstance) {
      CDBManager.sqlInstance = await initSqlJs();
    }
    return CDBManager.sqlInstance;
  }

  /** 初始化空卡池结构；落盘由调用方通过 saveDatabase / toBuffer 完成 */
  async createDatabase(): Promise<void> {
    const SQL = await CDBManager.getSqlInstance();
    const db = this.db ?? new SQL.Database();
    this.db = db;

    // IF NOT EXISTS：同一实例上重复调用（例如向已加载的卡池追加卡片）不应抛错
    // 创建 datas 表（卡片基本信息）
    db.run(`
      CREATE TABLE IF NOT EXISTS datas (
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

    // 创建 texts 表（卡片文本信息）
    db.run(`
      CREATE TABLE IF NOT EXISTS texts (
        id INTEGER PRIMARY KEY,
        name TEXT,
        desc TEXT,
        str1 TEXT,
        str2 TEXT,
        str3 TEXT,
        str4 TEXT,
        str5 TEXT,
        str6 TEXT,
        str7 TEXT,
        str8 TEXT,
        str9 TEXT,
        str10 TEXT,
        str11 TEXT,
        str12 TEXT,
        str13 TEXT,
        str14 TEXT,
        str15 TEXT,
        str16 TEXT
      )
    `);
  }

  async loadDatabase(filePath: string): Promise<void> {
    const SQL = await CDBManager.getSqlInstance();
    const buffer = await readFile(filePath);
    this.db = new SQL.Database(buffer);
  }

  async saveDatabase(filePath: string): Promise<void> {
    await writeFile(filePath, this.toBuffer());
  }

  /** 直接导出数据库字节，供打包/响应使用，无需先落盘再读回 */
  toBuffer(): Buffer {
    if (!this.db) {
      throw new Error('Database not initialized');
    }
    return Buffer.from(this.db.export());
  }

  addCard(card: CardData): void {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    // 插入基本数据
    const level = this.calculateLevel(card);

    // OR REPLACE：重复导出同一张卡时覆盖旧记录，而不是因主键冲突整批失败
    this.db.run(
      `INSERT OR REPLACE INTO datas (id, ot, alias, setcode, type, atk, def, level, race, attribute, category)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        card.id,
        3, // OCG + TCG
        card.alias ?? 0,
        toSetcodeNumber(card.setcode),
        card.type,
        card.type & CardType.MONSTER ? card.atk ?? 0 : 0,
        card.type & CardType.LINK
          ? card.linkMarkers?.reduce<number>((mask, bit) => mask | bit, 0) ?? card.def ?? 0
          : card.type & CardType.MONSTER ? card.def ?? 0 : 0,
        level,
        card.type & CardType.MONSTER ? card.race : 0,
        card.type & CardType.MONSTER ? card.attribute ?? 0 : 0,
        card.category ?? 0
      ]
    );

    this.db.run(
      `INSERT OR REPLACE INTO texts (id, name, desc, str1, str2, str3, str4, str5, str6, str7, str8,
        str9, str10, str11, str12, str13, str14, str15, str16)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [card.id, card.name ?? '', this.buildCardText(card), ...this.effectStringParams(card)]
    );
  }

  /**
   * 组装 texts.desc：日文优先，灵摆卡拼上灵摆效果段。
   * 与客户端 client-cdb.js 的口径保持一致，否则两端导出的卡池文本会不一致。
   */
  private buildCardText(card: CardData): string {
    const isJa = card.language === 'ja';
    let fullDesc = (isJa && card.jaDescription) ? card.jaDescription : (card.description ?? '');

    if (card.type & CardType.PENDULUM) {
      const pen = (isJa && card.jaPendulumDescription)
        ? card.jaPendulumDescription
        : (card.pendulumDescription ?? card.pendulumEffect ?? '');
      if (pen && !fullDesc.includes('【ペンデュラム効果】') && !fullDesc.includes('【灵摆效果】')) {
        fullDesc = isJa
          ? `【ペンデュラム効果】\n${pen}\n【モンスター効果】\n${fullDesc}`
          : `【灵摆效果】\n${pen}\n【怪兽效果】\n${fullDesc}`;
      }
    }

    // 卡池文本不保留注音标记 [漢字(ふりがな)]
    return fullDesc.replace(/\[([^\[\]]*?)[\(（][^\(\)（）]*?[\)）]\]/g, '$1');
  }

  /** 效果简述填入 str1..str16；游戏内 SetDescription(aux.Stringid(id,n)) 读的就是这些列 */
  private effectStringParams(card: CardData): string[] {
    const list = Array.isArray(card.effectStrings) ? card.effectStrings : [];
    const params: string[] = [];
    for (let i = 0; i < 16; i++) {
      params.push(typeof list[i] === 'string' ? list[i] : '');
    }
    return params;
  }

  addCards(cards: CardData[]): void {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    // 合并为一个事务：逐条 INSERT 会让每张卡都付一次隐式事务开销
    this.db.run('BEGIN TRANSACTION');
    try {
      for (const card of cards) {
        this.addCard(card);
      }
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
  }

  getCard(id: number): CardData | null {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    const result = this.db.exec(
      `SELECT d.*, t.name, t.desc 
       FROM datas d 
       JOIN texts t ON d.id = t.id 
       WHERE d.id = ?`,
      [id]
    );

    if (result.length === 0 || result[0].values.length === 0) {
      return null;
    }

    const row = result[0].values[0];
    return this.rowToCard(row);
  }

  getAllCards(): CardData[] {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    const result = this.db.exec(
      `SELECT d.*, t.name, t.desc 
       FROM datas d 
       JOIN texts t ON d.id = t.id 
       ORDER BY d.id`
    );

    if (result.length === 0) {
      return [];
    }

    return result[0].values.map(row => this.rowToCard(row));
  }

  private calculateLevel(card: CardData): number {
    if (!(card.type & CardType.MONSTER)) return 0;
    if (card.type & CardType.PENDULUM && card.scale !== undefined) {
      return ((card.scale & 255) * 0x1010000) + ((card.level || 0) & 255);
    }
    return card.level || 0;
  }

  private rowToCard(row: any[]): CardData {
    const [id, ot, alias, setcode, type, atk, def, level, race, attribute, category, name, desc] = row;
    
    const card: CardData = {
      id: id as number,
      name: name as string,
      type: type as CardType,
      race: race as number,
      description: desc as string
    };

    if (type & CardType.MONSTER) {
      card.attribute = attribute as number;
      card.atk = atk as number;
      if (type & CardType.LINK) {
        card.linkMarkers = [1, 2, 4, 8, 32, 64, 128, 256].filter(bit => def & bit);
      } else card.def = def as number;
      
      // 解码灵摆怪兽的等级和刻度
      if (type & CardType.PENDULUM) {
        card.scale = (level >> 16) & 255;
        card.level = level & 0xFFFF;
      } else {
        card.level = level as number;
      }
    }

    return card;
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}
