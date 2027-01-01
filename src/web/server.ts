import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { writeFile, mkdir } from 'fs/promises';
import { existsSync, readFileSync } from 'fs';
import { ScriptAssembler } from '../script-modules/script-assembler.js';
import { EFFECT_MODULES, getModulesForCardType } from '../script-modules/module-library.js';
import { CardImageGenerator } from '../image-generator.js';
import { decodeImageDataURL, isSafeAiEndpoint, isTrustedOrigin, parseCardId, sanitizePathComponent } from '../input-guard.js';
import { CDBManager, toSetcodeNumber } from '../cdb-manager.js';
import { AICardGenerator, AIConfig } from '../ai-generator.js';
import { ScriptTemplate } from '../script-modules/types.js';
import { CardData, CardImageOptions } from '../types.js';
import archiver from 'archiver';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_VERSION: string = (() => {
  try {
    return JSON.parse(readFileSync(path.join(__dirname, '../../package.json'), 'utf8')).version ?? 'unknown';
  } catch {
    return 'unknown';
  }
})();

const app = express();
const PORT = process.env.PORT || 3000;

// 配置文件上传
const storage = multer.memoryStorage();
const imageFileFilter = (req: any, file: any, cb: (error: Error | null, accept?: boolean) => void) => {
  if (file.mimetype.startsWith('image/')) {
    cb(null, true);
  } else {
    cb(new Error('Only image files are allowed'));
  }
};
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: imageFileFilter
});

// 中间件 - 优化：降低请求体限制，减少内存峰值
app.use(express.json({ limit: '10mb' })); // 从 50mb 降至 10mb（卡片数据通常 < 1mb）
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
const publicDir = existsSync(path.join(__dirname, 'public'))
  ? path.join(__dirname, 'public')
  : path.join(__dirname, '../../src/web/public');
app.use(express.static(publicDir));

// 工具实例 - 优化：全局单例，避免重复创建
const scriptAssembler = new ScriptAssembler();
const imageGenerator = new CardImageGenerator();

// 内存优化：CDB Manager 对象池（最多保留 5 个实例）
const cdbManagerPool: CDBManager[] = [];
const MAX_CDB_POOL_SIZE = 5;

function getCDBManager(): CDBManager {
  if (cdbManagerPool.length > 0) {
    return cdbManagerPool.pop()!;
  }
  return new CDBManager();
}

function releaseCDBManager(manager: CDBManager) {
  manager.close();
  if (cdbManagerPool.length < MAX_CDB_POOL_SIZE) {
    cdbManagerPool.push(manager);
  }
}

// ========== 请求来源与参数校验 ==========

// 服务只监听本机，但浏览器中打开的任意网页都能对它发起跨站请求，
// 而关停进程、写工作目录、代客户端访问外部 AI 端点这几类接口必须先确认来源。
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }
  const origin = req.header('origin') ?? req.header('referer');
  if (isTrustedOrigin(origin, req.header('host'))) {
    return next();
  }
  res.status(403).json({ error: '请求来源不可信，请通过本工具自身的页面调用该接口' });
});

/** 解析前端传来的 JSON 字段；出错时已回复 400 并返回 null */
function parseBodyJson(raw: unknown, field: string, res: express.Response): any {
  if (typeof raw !== 'string' || raw.length === 0) {
    res.status(400).json({ error: `缺少 ${field} 字段` });
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    res.status(400).json({ error: `${field} 不是合法 JSON` });
    return null;
  }
}

/** 校验卡片 ID：它会被拼进数据库名、文件名与下载名 */
function requireCardId(raw: unknown, res: express.Response): number | null {
  const id = parseCardId(raw);
  if (id === null) {
    res.status(400).json({ error: '卡片 ID 必须是 1 到 4294967295 之间的整数' });
  }
  return id;
}

/** AI 端点由客户端提供、服务端代为请求，需拒绝内网与元数据地址 */
function requireSafeAiEndpoint(aiConfig: AIConfig, res: express.Response): boolean {
  const endpoint = aiConfig.endpoint;
  if (endpoint && !isSafeAiEndpoint(endpoint)) {
    res.status(400).json({ error: 'AI 接口地址不合法：仅允许可公网解析的 http(s) 端点' });
    return false;
  }
  return true;
}

// ========== API路由 ==========

// 辅助函数：检测本机 YGOPRO 与 MDPro3 原卡池路径
function detectLocalCdb(): string | null {
  const appData = process.env.APPDATA || '';
  const localAppData = process.env.LOCALAPPDATA || '';
  const checkPaths = [
    'D:\\ygopro\\cards.cdb',
    'E:\\ygopro\\cards.cdb',
    'C:\\ygopro\\cards.cdb',
    'D:\\YGOPro\\cards.cdb',
    'E:\\YGOPro\\cards.cdb',
    'D:\\mdpro3\\cdb\\cards.cdb',
    'E:\\mdpro3\\cdb\\cards.cdb',
    'C:\\mdpro3\\cdb\\cards.cdb',
    path.join(appData, 'MyCardLibrary\\cards.cdb'),
    path.join(localAppData, 'mdpro3\\cdb\\cards.cdb'),
    'C:\\Program Files\\ygopro\\cards.cdb',
    'C:\\Program Files (x86)\\ygopro\\cards.cdb'
  ];
  for (const p of checkPaths) {
    if (existsSync(p)) return p;
  }
  return null;
}


// 检测本机 YGOPRO 或 MDPro3 原卡池
app.get('/api/detect-local-ygopro', (req, res) => {
  const p = detectLocalCdb();
  if (p) {
    res.json({ found: true, path: p });
  } else {
    res.json({ found: false });
  }
});

// 获取本机原卡池二进制数据
app.get('/api/local-cdb', (req, res) => {
  const p = detectLocalCdb();
  if (p && existsSync(p)) {
    res.sendFile(p);
  } else {
    res.status(404).json({ error: 'Local cards.cdb not found' });
  }
});

// 获取所有效果模块
app.get('/api/modules', (req, res) => {
  try {
    const cardType = req.query.cardType ? parseInt(req.query.cardType as string) : undefined;
    const modules = cardType ? getModulesForCardType(cardType) : EFFECT_MODULES;
    res.json(modules);
  } catch (error) {
    res.status(500).json({ error: 'Failed to load modules' });
  }
});

// 获取单个模块详情
app.get('/api/modules/:id', (req, res) => {
  try {
    const module = EFFECT_MODULES.find(m => m.id === req.params.id);
    if (!module) {
      return res.status(404).json({ error: 'Module not found' });
    }
    res.json(module);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get module' });
  }
});

// 生成脚本
app.post('/api/generate', async (req, res) => {
  try {
    const template: ScriptTemplate = req.body;
    const result = scriptAssembler.generateScript(template);
    const validation = scriptAssembler.validateScript(result.lua);
    
    res.json({
      ...result,
      validation
    });
  } catch (error) {
    console.error('Script generation error:', error);
    res.status(500).json({ 
      error: 'Script generation failed', 
      message: error instanceof Error ? error.message : String(error)
    });
  }
});

// 生成卡片图片
app.post('/api/generate-image', upload.single('image'), async (req, res) => {
  try {
    const cardData: CardData | null = parseBodyJson(req.body.cardData, 'cardData', res);
    if (!cardData) return;

    const id = requireCardId(cardData.id, res);
    if (id === null) return;
    cardData.id = id;

    // 直接渲染成内存中的 PNG：不再向 temp 目录写入卡图与上传件
    const buffer = await imageGenerator.renderCardImage(cardData, {
      imageData: req.file ? req.file.buffer : undefined
    });
    res.type('image/png').send(buffer);
  } catch (error) {
    console.error('Image generation error:', error);
    res.status(500).json({ 
      error: 'Image generation failed',
      message: error instanceof Error ? error.message : String(error)
    });
  }
});

// 生成完整卡片（脚本 + 图片 + CDB）并直接下载 ZIP 包
app.post('/api/download-card-zip', upload.single('image'), async (req, res) => {
  try {
    const template: ScriptTemplate | null = parseBodyJson(req.body.template, 'template', res);
    if (!template) return;

    const cardData = template.cardData as CardData | undefined;
    const id = requireCardId(cardData?.id, res);
    if (id === null || !cardData) return;
    cardData.id = id;

    // 1. 生成脚本
    const scriptResult = scriptAssembler.generateScript(template);

    // 2. 生成 CDB：导出到内存，不落 temp 盘
    const cdbManager = getCDBManager();
    let cdbBuffer: Buffer;
    try {
      await cdbManager.createDatabase();
      cdbManager.addCard(cardData);
      cdbBuffer = cdbManager.toBuffer();
    } finally {
      releaseCDBManager(cdbManager);
    }

    // 3. 生成卡图
    const imageBuffer = await imageGenerator.renderCardImage(cardData, {
      imageData: req.file ? req.file.buffer : undefined
    });

    // 4. 打包为 ZIP 输出
    // ASCII 回退名 + RFC 5987 中文名，避免把未编码的卡名直接写进响应头
    const safeName = sanitizePathComponent(cardData.name, 'card');
    const encodedName = encodeURIComponent(`card_${id}_${safeName}.zip`);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="card_${id}.zip"; filename*=UTF-8''${encodedName}`
    );

    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.pipe(res);

    archive.append(scriptResult.lua, { name: `script/c${id}.lua` });
    archive.append(cdbBuffer, { name: `${id}.cdb` });
    archive.append(imageBuffer, { name: `pics/${id}.png` });
    if (req.file) {
      archive.append(req.file.buffer, { name: 'artwork.png' });
    }

    await archive.finalize();
  } catch (error) {
    console.error('ZIP download error:', error);
    res.status(500).json({ error: 'Failed to create card zip package' });
  }
});

// 生成完整卡片（脚本 + 图片 + CDB，保存到本地目录）
app.post('/api/generate-complete', upload.single('image'), async (req, res) => {
  try {
    const template: ScriptTemplate | null = parseBodyJson(req.body.template, 'template', res);
    if (!template) return;

    const cardData = template.cardData as CardData | undefined;
    const id = requireCardId(cardData?.id, res);
    if (id === null || !cardData) return;
    cardData.id = id;

    // 分量已净化：卡名中的路径分隔符与上跳序列不会把文件写出工作目录
    const safeName = sanitizePathComponent(cardData.name, 'card');
    const workspaceDir = path.join(__dirname, '../../workspace', `card_${id}`);
    await mkdir(workspaceDir, { recursive: true });
    await mkdir(path.join(workspaceDir, 'script'), { recursive: true });
    await mkdir(path.join(workspaceDir, 'images'), { recursive: true });
    
    // 1. 生成脚本
    const scriptResult = scriptAssembler.generateScript(template);
    const scriptPath = path.join(workspaceDir, 'script', `c${id}.lua`);
    await writeFile(scriptPath, scriptResult.lua);
    
    // 2. 生成CDB数据库 - 优化：使用对象池
    const cdbManager = getCDBManager();
    const cdbPath = path.join(workspaceDir, `${id}.cdb`);
    try {
      await cdbManager.createDatabase();
      cdbManager.addCard(cardData);
      await cdbManager.saveDatabase(cdbPath);
    } finally {
      releaseCDBManager(cdbManager);
    }
    
    // 3. 生成卡片图片
    const imageOptions: CardImageOptions = {};
    if (req.file) {
      const uploadedImagePath = path.join(workspaceDir, 'images', 'artwork.png');
      await writeFile(uploadedImagePath, req.file.buffer);
      imageOptions.imageData = req.file.buffer;
    }
    
    const imagePath = path.join(workspaceDir, 'images', `${id}_${safeName}.png`);
    await imageGenerator.generateCardImage(cardData, imageOptions, imagePath);
    
    res.json({
      success: true,
      files: {
        script: scriptPath,
        cdb: cdbPath,
        image: imagePath
      },
      script: scriptResult,
      workspace: workspaceDir
    });
  } catch (error) {
    console.error('Complete generation error:', error);
    res.status(500).json({
      error: 'Complete generation failed',
      message: error instanceof Error ? error.message : String(error)
    });
  }
});

// ========== 卡库批量导出 ==========

/** 单次导出的卡片上限：逐张转码卡面与打包都是重活 */
const MAX_EXPORT_CARDS = 300;

// 卡库导出的表单字段是整段 JSON（含卡面 base64），远超 multer 默认的 100KB 字段上限；
// 单卡导出还允许附带一张高清卡面，用来替代卡库里存的缩略图
const exportUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: imageFileFilter,
  limits: { fieldSize: 32 * 1024 * 1024, fileSize: 24 * 1024 * 1024, files: 1 }
});

/**
 * 卡牌库记录：由 app.js 的 saveCurrentCardToLibrary 写入，
 * 除卡面数据外还带已编译的 Lua 全文 scriptCode 与卡面快照 imageBase64。
 */
interface LibraryCard extends CardData {
  scriptCode?: string;
  imageBase64?: string;
}

/**
 * 校验单张卡库记录。type / race 缺失时沿用客户端导出的默认值，
 * 否则位运算与 SQL 参数绑定都会拿到 undefined。
 */
function readLibraryCard(input: unknown, res: express.Response): LibraryCard | null {
  const item = input as any;
  const id = parseCardId(item?.id);
  if (id === null) {
    res.status(400).json({ error: `卡片 ID 非法：${String(item?.id)}` });
    return null;
  }

  return {
    ...item,
    id,
    name: typeof item.name === 'string' ? item.name : '',
    description: typeof item.description === 'string' ? item.description : '',
    type: Number(item.type) || 33,
    race: Number(item.race) || 1,
    effectStrings: Array.isArray(item.effectStrings) ? item.effectStrings : []
  };
}

/** 读取 card / cards 字段并逐张校验；任一张非法即整体拒绝 */
function readLibraryCards(raw: unknown, field: string, res: express.Response): LibraryCard[] | null {
  const parsed = parseBodyJson(raw, field, res);
  if (parsed === null) return null;

  const list: unknown[] | null = field === 'cards' ? (Array.isArray(parsed) ? parsed : null) : [parsed];
  if (list === null) {
    res.status(400).json({ error: `${field} 字段必须是卡片数组` });
    return null;
  }
  if (list.length === 0) {
    res.status(400).json({ error: '没有可导出的卡片' });
    return null;
  }
  if (list.length > MAX_EXPORT_CARDS) {
    res.status(400).json({ error: `单次最多导出 ${MAX_EXPORT_CARDS} 张卡片，当前 ${list.length} 张` });
    return null;
  }

  // 同一卡密只保留一份，与卡库 saveCard 的按 ID 覆盖语义一致
  const byId = new Map<number, LibraryCard>();
  for (const item of list) {
    const card = readLibraryCard(item, res);
    if (!card) return null;
    if (byId.has(card.id)) {
      console.warn(`[Export] 卡密重复: ${card.id}，使用后出现的记录`);
    }
    byId.set(card.id, card);
  }

  return [...byId.values()];
}

/** 没有脚本记录时给出可被游戏加载的占位脚本，避免整个卡包因缺文件报错 */
function scriptForCard(card: LibraryCard): string {
  const code = typeof card.scriptCode === 'string' ? card.scriptCode.trim() : '';
  if (code) return code;

  console.warn(`[Export] 卡片 ${card.id} 缺少 scriptCode，写入占位脚本`);
  return `--[[
卡片名称: ${card.name}
卡片ID: ${card.id}
说明: 卡牌库记录中没有脚本，此处为占位脚本；请在制卡器中重新生成效果脚本后再导出。
]]
local s,id,o=GetID()
function s.initial_effect(c)
end
`;
}

/** 自定义字段登记，与客户端 output.js 生成的 !setname 行保持一致 */
function buildStringsConf(cards: LibraryCard[]): string | null {
  const seen = new Set<number>();
  const lines: string[] = [];

  for (const card of cards) {
    const setcode = toSetcodeNumber(card.setcode);
    const archetype = typeof card.archetype === 'string' ? card.archetype.trim() : '';
    if (!setcode || !archetype || seen.has(setcode)) continue;
    seen.add(setcode);
    lines.push(`!setname 0x${setcode.toString(16)} ${archetype}`);
  }

  return lines.length > 0 ? `${lines.join('\n')}\n` : null;
}

/**
 * 按 YGOPro / MDPro3 目录结构流式打包：
 * 单卡 -> {id}.cdb + script/ + pics/ + strings.conf
 * 多卡 -> cards.cdb + pack.json + script/ + pics/ + strings.conf
 *
 * faceOverride：前端离屏重绘的高清卡面。卡库里只存了合成后的缩略图，
 * 导出当前正在编辑的那张卡时可以带上它，pics/ 分辨率就不会被缩略图拖低。
 */
async function streamCardPackage(
  res: express.Response,
  cards: LibraryCard[],
  options: { downloadName: string; singleCard: boolean; packName?: string; faceOverride?: Buffer | null }
): Promise<void> {
  const asciiName = options.singleCard ? `card_${cards[0].id}.zip` : 'cards_export.zip';
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(options.downloadName)}`
  );

  const archive = archiver('zip', { zlib: { level: 9 } });
  archive.on('warning', (err: any) => {
    if (err.code !== 'ENOENT') console.error('Archive warning:', err);
  });
  archive.on('error', (err: any) => {
    console.error('Archive error:', err);
    if (res.headersSent) res.destroy();
    else res.status(500).json({ error: '打包失败' });
  });
  archive.pipe(res);

  const cdbManager = getCDBManager();
  try {
    await cdbManager.createDatabase();
    cdbManager.addCards(cards);
    archive.append(cdbManager.toBuffer(), {
      name: options.singleCard ? `${cards[0].id}.cdb` : 'cards.cdb'
    });
  } finally {
    releaseCDBManager(cdbManager);
  }

  if (!options.singleCard) {
    const packMeta = {
      name: options.packName ?? '自定义扩展卡包',
      author: '游戏王AI制卡器',
      version: APP_VERSION,
      description: `由卡牌库导出的扩展卡包 (共 ${cards.length} 张卡片)`,
      id: `custom_pack_${cards[0].id}`,
      cards_count: cards.length
    };
    archive.append(JSON.stringify(packMeta, null, 2), { name: 'pack.json' });
  }

  const stringsConf = buildStringsConf(cards);
  if (stringsConf) archive.append(stringsConf, { name: 'strings.conf' });

  for (const card of cards) {
    archive.append(scriptForCard(card), { name: `script/c${card.id}.lua` });

    // 附带的高清卡面优先，其余情况用卡库存的快照；两者都转成真 PNG
    const override = options.faceOverride && cards.length === 1 ? options.faceOverride : null;
    const snapshot = override ?? decodeImageDataURL(card.imageBase64);
    if (snapshot) {
      const png = await imageGenerator.transcodeToPng(snapshot);
      if (png) archive.append(png, { name: `pics/${card.id}.png` });
    }
  }

  await archive.finalize();
}

/** 流式响应已开始后无法再回 JSON，错误只能记日志并断开 */
function respondExportError(res: express.Response, label: string, error: unknown): void {
  console.error(`${label} error:`, error);
  if (!res.headersSent) {
    res.status(500).json({
      error: `${label} failed`,
      message: error instanceof Error ? error.message : String(error)
    });
  }
}

// 导出单张卡库卡片（可选附带 image 字段：前端离屏重绘的高清卡面）
app.post('/api/export-single-card', exportUpload.single('image'), async (req, res) => {
  try {
    const cards = readLibraryCards(req.body.card, 'card', res);
    if (!cards) return;

    const card = cards[0];
    await streamCardPackage(res, cards, {
      singleCard: true,
      faceOverride: req.file ? req.file.buffer : null,
      downloadName: `YGOPro_Exp_${card.id}_${sanitizePathComponent(card.name)}.zip`
    });
  } catch (error) {
    respondExportError(res, 'Single card export', error);
  }
});

// 导出选中的多张卡片
app.post('/api/export-cards', exportUpload.none(), async (req, res) => {
  try {
    const cards = readLibraryCards(req.body.cards, 'cards', res);
    if (!cards) return;

    await streamCardPackage(res, cards, {
      singleCard: false,
      packName: `选中卡包（${cards.length} 张）`,
      downloadName: `yugioh_cards_selected_${cards.length}.zip`
    });
  } catch (error) {
    respondExportError(res, 'Cards export', error);
  }
});

// 按字段（系列）导出整组卡片
app.post('/api/export-archetype', exportUpload.none(), async (req, res) => {
  try {
    const archetype = typeof req.body.archetype === 'string' ? req.body.archetype.trim().slice(0, 60) : '';
    if (!archetype) {
      return res.status(400).json({ error: '缺少 archetype 字段名' });
    }

    const cards = readLibraryCards(req.body.cards, 'cards', res);
    if (!cards) return;

    await streamCardPackage(res, cards, {
      singleCard: false,
      packName: archetype,
      downloadName: `yugioh_${sanitizePathComponent(archetype)}_${cards.length}张.zip`
    });
  } catch (error) {
    respondExportError(res, 'Archetype export', error);
  }
});

// 下载脚本文件
app.post('/api/download-script', async (req, res) => {
  try {
    const { lua, cardId, cardName } = req.body;
    const filename = `c${cardId}.lua`;
    
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(lua);
  } catch (error) {
    res.status(500).json({ error: 'Download failed' });
  }
});

// 下载卡片图片
app.post('/api/download-image', async (req, res) => {
  try {
    const { imageBase64, cardId, cardName } = req.body;
    
    if (!imageBase64) {
      return res.status(400).json({ error: 'No image data provided' });
    }
    
    // 转换base64为buffer
    const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, '');
    const imageBuffer = Buffer.from(base64Data, 'base64');
    
    const filename = `${cardId}_${cardName || 'card'}.png`;
    
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(imageBuffer);
  } catch (error) {
    console.error('Image download error:', error);
    res.status(500).json({ error: 'Download failed' });
  }
});

// AI生成卡片
app.post('/api/ai-generate-card', async (req, res) => {
  try {
    const { prompt, cardType, theme, aiConfig } = req.body;

    if (!aiConfig || !aiConfig.apiKey) {
      return res.status(400).json({ error: 'AI API not configured' });
    }
    if (!requireSafeAiEndpoint(aiConfig as AIConfig, res)) return;
    if (typeof prompt !== 'string' || prompt.trim().length === 0) {
      return res.status(400).json({ error: '缺少创意描述 prompt' });
    }
    if (prompt.length > 4000) {
      return res.status(400).json({ error: '创意描述过长（上限 4000 字）' });
    }

    const aiGenerator = new AICardGenerator(aiConfig as AIConfig);

    const cardData = await aiGenerator.generateCard({
      prompt,
      cardType,
      theme,
      startId: Math.floor(Math.random() * 900000000) + 100000000
    });

    res.json(cardData);
  } catch (error) {
    console.error('AI generation error:', error);
    res.status(500).json({
      error: 'AI generation failed',
      message: error instanceof Error ? error.message : String(error)
    });
  }
});

// AI推荐效果
app.post('/api/ai-suggest-effects', async (req, res) => {
  try {
    const { cardName, cardDesc, cardType, aiConfig } = req.body;

    if (!aiConfig || !aiConfig.apiKey) {
      return res.status(400).json({ error: 'AI API not configured' });
    }
    if (!requireSafeAiEndpoint(aiConfig as AIConfig, res)) return;

    // 只把真实存在的模块 ID 交给模型，返回结果再按同一白名单过滤，
    // 避免模型编造的 ID 进入后续 Lua 装配
    const catalog = EFFECT_MODULES
      .filter(m => getModulesForCardType(Number(cardType)).some(x => x.id === m.id))
      .map(m => ({ id: m.id, name: m.name, description: m.description }));

    const aiGenerator = new AICardGenerator(aiConfig as AIConfig);
    const content = await aiGenerator.suggestEffects({
      cardName: String(cardName ?? ''),
      cardDesc: String(cardDesc ?? ''),
      catalog
    });

    const allowed = new Set(catalog.map(m => m.id));
    const effects = content
      .map(item => ({
        moduleId: String(item?.moduleId ?? ''),
        reason: typeof item?.reason === 'string' ? item.reason.slice(0, 200) : '',
        parameters: item?.parameters && typeof item.parameters === 'object' ? item.parameters : {}
      }))
      .filter(item => allowed.has(item.moduleId))
      .slice(0, 8);

    res.json({ effects });
  } catch (error) {
    console.error('AI suggest error:', error);
    res.status(500).json({
      error: 'Effect suggestion failed',
      message: error instanceof Error ? error.message : String(error)
    });
  }
});

// 测试AI连接（发起真实请求验证配置）
app.post('/api/test-ai', async (req, res) => {
  try {
    const { provider, apiKey, endpoint, model } = req.body;

    if (!apiKey) {
      return res.status(400).json({ success: false, error: 'API Key is required' });
    }
    if (endpoint && !isSafeAiEndpoint(endpoint)) {
      return res.status(400).json({ success: false, error: '接口地址不合法：仅允许可公网解析的 http(s) 端点' });
    }

    const aiGenerator = new AICardGenerator({ provider, apiKey, endpoint, model } as AIConfig);
    const result = await aiGenerator.testConnection();
    res.json(result);
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
});

// 健康检查
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    modulesCount: EFFECT_MODULES.length,
    version: APP_VERSION
  });
});

// 退出并彻底终止后台服务
app.post('/api/shutdown', (req, res) => {
  res.json({ 
    success: true, 
    message: '正在完全终止服务进程与释放端口...' 
  });
  setTimeout(() => {
    console.log('[Server] 收到前端退出确认指令，正在彻底杀死服务进程...');
    process.exit(0);
  }, 250);
});

// 错误处理中间件
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Server error:', err);
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : 'Something went wrong'
  });
});

// 启动服务器
app.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════════════════════════╗
║                                                            ║
║   🎴 游戏王AI制卡器 - 已启动                              ║
║                                                            ║
║   访问地址: http://localhost:${PORT}                        ║
║                                                            ║
║   核心功能:                                                ║
║   ✓ AI自动生成卡片                                        ║
║   ✓ 图形化脚本编辑（12个效果模块）                        ║
║   ✓ 自定义卡图上传                                        ║
║   ✓ 卡牌库管理                                            ║
║   ✓ 完整文件输出（脚本+图片+CDB）                         ║
║                                                            ║
║   API端点: ${EFFECT_MODULES.length} 个效果模块                              ║
║                                                            ║
╚════════════════════════════════════════════════════════════╝
  `);
});

export default app;
