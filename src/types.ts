export interface CardData {
  id: number;
  name: string;
  type: CardType;
  race: Race;
  attribute?: Attribute;
  level?: number;
  atk?: number;
  def?: number;
  scale?: number;
  linkMarkers?: LinkMarker[];
  description: string;
  pendulumEffect?: string;
  imageUrl?: string;

  /** 字段/系列名，导出时写入 strings.conf 的 !setname */
  archetype?: string;
  /** 系列码，前端存 '0x7f01' 形式的十六进制字符串，也兼容十进制数字 */
  setcode?: string | number;
  /** datas.category：效果类别位掩码 */
  category?: number;
  /** 同名卡别名（原卡对应 ID） */
  alias?: number;
  /** 各效果的简要描述，写入 texts.str1..str16，缺失会让游戏内显示 Unknown */
  effectStrings?: string[];
  /** 'ja' 时优先取日文文本 */
  language?: string;
  jaDescription?: string;
  pendulumDescription?: string;
  jaPendulumDescription?: string;
}

export enum CardType {
  MONSTER = 0x1,
  SPELL = 0x2,
  TRAP = 0x4,
  NORMAL = 0x10,
  EFFECT = 0x20,
  FUSION = 0x40,
  RITUAL = 0x80,
  TRAPMONSTER = 0x100,
  SPIRIT = 0x200,
  UNION = 0x400,
  DUAL = 0x800,
  TUNER = 0x1000,
  SYNCHRO = 0x2000,
  TOKEN = 0x4000,
  QUICKPLAY = 0x10000,
  CONTINUOUS = 0x20000,
  EQUIP = 0x40000,
  FIELD = 0x80000,
  COUNTER = 0x100000,
  FLIP = 0x200000,
  TOON = 0x400000,
  XYZ = 0x800000,
  PENDULUM = 0x1000000,
  SPSUMMON = 0x2000000,
  LINK = 0x4000000
}

export enum Race {
  WARRIOR = 0x1,
  SPELLCASTER = 0x2,
  FAIRY = 0x4,
  FIEND = 0x8,
  ZOMBIE = 0x10,
  MACHINE = 0x20,
  AQUA = 0x40,
  PYRO = 0x80,
  ROCK = 0x100,
  WINDBEAST = 0x200,
  PLANT = 0x400,
  INSECT = 0x800,
  THUNDER = 0x1000,
  DRAGON = 0x2000,
  BEAST = 0x4000,
  BEASTWARRIOR = 0x8000,
  DINOSAUR = 0x10000,
  FISH = 0x20000,
  SEASERPENT = 0x40000,
  REPTILE = 0x80000,
  PSYCHO = 0x100000,
  DIVINE = 0x200000,
  CREATORGOD = 0x400000,
  WYRM = 0x800000,
  CYBERSE = 0x1000000,
  ILLUSION = 0x2000000
}

export enum Attribute {
  EARTH = 0x1,
  WATER = 0x2,
  FIRE = 0x4,
  WIND = 0x8,
  LIGHT = 0x10,
  DARK = 0x20,
  DIVINE = 0x40
}

export enum LinkMarker {
  BOTTOM_LEFT = 0x001,
  BOTTOM = 0x002,
  BOTTOM_RIGHT = 0x004,
  LEFT = 0x008,
  RIGHT = 0x020,
  TOP_LEFT = 0x040,
  TOP = 0x080,
  TOP_RIGHT = 0x100
}

export interface AICardRequest {
  prompt: string;
  cardType?: 'monster' | 'spell' | 'trap';
  theme?: string;
  startId?: number;
}

export interface CardImageOptions {
  imageUrl?: string;
  imagePath?: string;
  /** 已在内存中的卡图，优先于路径，避免为一次渲染落盘临时文件 */
  imageData?: Buffer;
  customBackground?: string;
  foil?: boolean;
}
