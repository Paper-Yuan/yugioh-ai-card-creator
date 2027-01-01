// ========== 卡牌库管理（优化版：支持字段分类）==========

// 缺卡图时的占位卡面：与 app.js 的示例卡图为同一资源，浏览器已缓存该文件
const CARD_PLACEHOLDER = './assets/yugioh/image/demo_card.png';

// 卡名与字段名可能来自 AI 返回或外部导入的 JSON，拼进 innerHTML 前必须转义
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// onclick 里内插的卡密属于 JS 上下文，转义挡不住注入，只能收敛成整数
function numericId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id >= 0 ? id : 0;
}

class CardLibrary {
  constructor() {
    this.cards = [];
    this.filteredCards = [];
    this.selectedCards = new Set();
    this.currentArchetype = 'all';
    this.loadCards();
  }

  // 从localStorage加载卡片
  loadCards() {
    const saved = localStorage.getItem('yugioh_cards');
    if (!saved) return;

    let parsed;
    try {
      parsed = JSON.parse(saved);
    } catch (error) {
      // 写入被截断或手动改过 localStorage 时不能让整个 library.js 抛错中断
      console.error('卡库数据损坏，已忽略本次载入:', error);
      this.cards = [];
      this.filteredCards = [];
      return;
    }

    // 载入即把卡密归一为整数，后续内插到 data-* / onclick 才安全
    this.cards = (Array.isArray(parsed) ? parsed : [])
      .filter(card => card && typeof card === 'object')
      .map(card => ({ ...card, id: numericId(card.id) }));
    this.filteredCards = [...this.cards];
    this.updateStats();
    this.renderCards();
    this.updateArchetypeFilter();
  }

  // 保存卡片
  saveCard(card) {
    const index = this.cards.findIndex(c => c.id === card.id);
    if (index >= 0) {
      this.cards[index] = card;
    } else {
      this.cards.push(card);
    }
    localStorage.setItem('yugioh_cards', JSON.stringify(this.cards));
    this.loadCards();
  }

  // 删除卡片
  async deleteCard(cardId) {
    const confirmed = await mobileEnhancements.showConfirm('确定要删除这张卡片吗？', '删除卡片');
    if (confirmed) {
      this.cards = this.cards.filter(c => c.id !== cardId);
      localStorage.setItem('yugioh_cards', JSON.stringify(this.cards));
      this.selectedCards.delete(cardId);
      this.loadCards();
      showNotification('卡片已删除', 'success');
    }
  }

  // 统计栏节点可能不存在（页面精简后 #genericCount / #selectedCount 已移除），
  // 缺节点就跳过——否则这里抛错会让 loadCards 后面的 renderCards 整个中断
  setStat(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  // 更新统计（包含字段统计）
  updateStats() {
    // 总卡片数
    this.setStat('totalCards', this.cards.length);

    // 获取所有字段
    const archetypes = new Set();
    let genericCount = 0;
    
    this.cards.forEach(card => {
      if (card.archetype && card.archetype.trim() !== '') {
        archetypes.add(card.archetype.trim());
      } else {
        genericCount++;
      }
    });

    // 字段数量
    this.setStat('archetypeCount', archetypes.size);

    // 泛用卡数量
    this.setStat('genericCount', genericCount);

    // 已选择数量
    this.setStat('selectedCount', this.selectedCards.size);
  }

  // 更新字段过滤器选项
  updateArchetypeFilter() {
    const select = document.getElementById('filterArchetype');
    if (!select) return;

    const archetypes = new Set();
    
    this.cards.forEach(card => {
      if (card.archetype && card.archetype.trim() !== '') {
        archetypes.add(card.archetype.trim());
      }
    });
    
    // 保存当前选中值
    const currentValue = select.value;
    
    // 重建选项
    let html = '<option value="all">全部字段</option>';
    html += '<option value="generic">泛用卡</option>';
    
    Array.from(archetypes).sort().forEach(archetype => {
      const safe = escapeHtml(archetype);
      html += `<option value="${safe}">${safe}</option>`;
    });
    
    select.innerHTML = html;
    
    // 恢复选中值
    if (currentValue) {
      select.value = currentValue;
    }
  }

  // 渲染卡片列表
  renderCards() {
    const grid = document.getElementById('cardGrid');
    
    if (this.filteredCards.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <p>暂无卡片</p>
          <button class="btn btn-primary" onclick="navigateTo('card-maker')">开始制作</button>
        </div>
      `;
      return;
    }

    grid.innerHTML = this.filteredCards.map(card => {
      const isSelected = this.selectedCards.has(card.id);
      const cardId = numericId(card.id);
      return `
        <div class="card-item ${isSelected ? 'selected' : ''}" data-card-id="${cardId}">
          <div class="card-select-checkbox">
            <input type="checkbox" 
                   ${isSelected ? 'checked' : ''} 
                   onclick="library.toggleSelect(${cardId}, event)">
          </div>
          <img class="card-item-image" 
               src="${card.imageBase64 || CARD_PLACEHOLDER}" 
               alt="${escapeHtml(card.name)}"
               onclick="viewCardDetail(${cardId})"
               onerror="this.src='${CARD_PLACEHOLDER}'">
          <div class="card-item-info">
            <div class="card-item-name">${escapeHtml(card.name)}</div>
            <div class="card-item-archetype">${escapeHtml(card.archetype || '泛用')}</div>
            <div class="card-item-type">${this.getTypeName(card.type)}</div>
            <div style="margin-top: 8px; display: flex; gap: 4px;">
              <button class="btn btn-sm btn-secondary" onclick="editCard(${cardId})">
                ✏️
              </button>
              <button class="btn btn-sm btn-danger" onclick="library.deleteCard(${cardId})">
                🗑️
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  // 切换卡片选中状态
  toggleSelect(cardId, event) {
    event.stopPropagation();
    
    if (this.selectedCards.has(cardId)) {
      this.selectedCards.delete(cardId);
    } else {
      this.selectedCards.add(cardId);
    }
    
    this.updateStats();
    this.renderCards();
  }

  // 全选
  selectAll() {
    this.filteredCards.forEach(card => {
      this.selectedCards.add(card.id);
    });
    this.updateStats();
    this.renderCards();
  }

  // 取消选择
  clearSelection() {
    this.selectedCards.clear();
    this.updateStats();
    this.renderCards();
  }

  // 按字段过滤
  filterByArchetype() {
    const select = document.getElementById('filterArchetype');
    if (!select) return;

    const archetype = select.value;
    this.currentArchetype = archetype;
    
    if (archetype === 'all') {
      this.filteredCards = [...this.cards];
    } else if (archetype === 'generic') {
      this.filteredCards = this.cards.filter(c => !c.archetype || c.archetype.trim() === '');
    } else {
      this.filteredCards = this.cards.filter(c => c.archetype === archetype);
    }
    
    this.renderCards();
  }

  // 搜索卡片
  searchCards(query) {
    query = query.toLowerCase();
    
    let baseCards = this.cards;
    
    // 如果有字段过滤，先应用
    if (this.currentArchetype !== 'all') {
      if (this.currentArchetype === 'generic') {
        baseCards = this.cards.filter(c => !c.archetype || c.archetype.trim() === '');
      } else {
        baseCards = this.cards.filter(c => c.archetype === this.currentArchetype);
      }
    }
    
    this.filteredCards = baseCards.filter(card => 
      card.name.toLowerCase().includes(query) ||
      (card.description && card.description.toLowerCase().includes(query)) ||
      (card.archetype && card.archetype.toLowerCase().includes(query))
    );
    
    this.renderCards();
  }

  // 过滤卡片类型
  filterCards(type) {
    let baseCards = this.cards;
    
    // 先应用字段过滤
    if (this.currentArchetype !== 'all') {
      if (this.currentArchetype === 'generic') {
        baseCards = this.cards.filter(c => !c.archetype || c.archetype.trim() === '');
      } else {
        baseCards = this.cards.filter(c => c.archetype === this.currentArchetype);
      }
    }
    
    if (type === 'all') {
      this.filteredCards = baseCards;
    } else {
      this.filteredCards = baseCards.filter(c => c.type === parseInt(type));
    }
    
    this.renderCards();
  }

  // 导出选中的卡片
  async exportSelected() {
    if (this.selectedCards.size === 0) {
      showNotification('请先选择要导出的卡片', 'error');
      return;
    }

    showLoading(true, '正在导出选中卡片...');

    try {
      const selectedCardData = this.cards.filter(c => this.selectedCards.has(c.id));

      // 与 server.ts 的 MAX_EXPORT_CARDS 一致：超出就本地打包，不白跑一趟
      const buildLocal = () => buildLibraryPackage(selectedCardData, {
        packName: `选中卡包（${selectedCardData.length} 张）`
      });

      let result;
      if (selectedCardData.length > 300) {
        result = { blob: await buildLocal(), via: '本地打包' };
      } else {
        const formData = new FormData();
        formData.append('cards', JSON.stringify(selectedCardData));
        result = await requestLibraryPackage('/api/export-cards', formData, buildLocal);
      }

      triggerBrowserDownload(result.blob, `yugioh_cards_selected_${Date.now()}.zip`);
      showNotification(`✅ 已导出 ${selectedCardData.length} 张卡片（${result.via}）`, 'success');
    } catch (error) {
      console.error('Export error:', error);
      showNotification('导出失败：' + error.message, 'error');
    } finally {
      showLoading(false);
    }
  }

  // 导出当前字段的所有卡片
  async exportByArchetype() {
    if (this.currentArchetype === 'all') {
      showNotification('请先选择一个字段', 'error');
      return;
    }

    const archetypeName = this.currentArchetype === 'generic' ? '泛用' : this.currentArchetype;
    
    const confirmed = await mobileEnhancements.showConfirm(
      `确定要导出"${archetypeName}"字段的所有卡片吗？`,
      '导出字段卡片'
    );
    if (!confirmed) {
      return;
    }

    showLoading(true, `正在导出"${archetypeName}"字段...`);

    try {
      let cardsToExport;
      
      if (this.currentArchetype === 'generic') {
        cardsToExport = this.cards.filter(c => !c.archetype || c.archetype.trim() === '');
      } else {
        cardsToExport = this.cards.filter(c => c.archetype === this.currentArchetype);
      }

      if (cardsToExport.length === 0) {
        showNotification('该字段下没有卡片', 'error');
        return;
      }

      // 与 server.ts 的 MAX_EXPORT_CARDS 一致：超出就本地打包，不白跑一趟
      const buildLocal = () => buildLibraryPackage(cardsToExport, { packName: archetypeName });

      let result;
      if (cardsToExport.length > 300) {
        result = { blob: await buildLocal(), via: '本地打包' };
      } else {
        const formData = new FormData();
        formData.append('cards', JSON.stringify(cardsToExport));
        formData.append('archetype', archetypeName);
        result = await requestLibraryPackage('/api/export-archetype', formData, buildLocal);
      }

      triggerBrowserDownload(result.blob, `yugioh_${archetypeName}_${Date.now()}.zip`);
      showNotification(`✅ 已导出"${archetypeName}"字段 ${cardsToExport.length} 张卡片（${result.via}）`, 'success');
    } catch (error) {
      console.error('Export archetype error:', error);
      showNotification('导出失败：' + error.message, 'error');
    } finally {
      showLoading(false);
    }
  }

  // 导出所有卡片
  async exportAll() {
    if (this.cards.length === 0) {
      showNotification('没有可导出的卡片', 'error');
      return;
    }

    const data = JSON.stringify(this.cards, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yugioh_cards_all_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    
    showNotification('卡片库已导出', 'success');
  }

  // 导入卡片
  async importCards(file) {
    try {
      const text = await file.text();
      const imported = JSON.parse(text);
      
      if (!Array.isArray(imported)) {
        throw new Error('Invalid format');
      }

      let addedCount = 0;
      let skippedCount = 0;

      for (const card of imported) {
        const exists = this.cards.find(c => c.id === card.id);
        if (exists) {
          const confirmed = await mobileEnhancements.showConfirm(
            `卡片 ${card.name} (ID: ${card.id}) 已存在，是否覆盖？`,
            '覆盖确认'
          );
          if (confirmed) {
            this.saveCard(card);
            addedCount++;
          } else {
            skippedCount++;
          }
        } else {
          this.saveCard(card);
          addedCount++;
        }
      }

      showNotification(`成功导入 ${addedCount} 张卡片${skippedCount > 0 ? `，跳过 ${skippedCount} 张` : ''}`, 'success');
    } catch (error) {
      showNotification('导入失败：文件格式错误', 'error');
    }
  }

  getTypeName(type) {
    // type 是位掩码（效果怪兽=0x21、装备魔法=0x2|0x40000 等），
    // 用 1/2/4 精确匹配会让几乎所有真实卡牌显示「未知」，这里只看主类别
    if (type & 1) return '怪兽卡';
    if (type & 2) return '魔法卡';
    if (type & 4) return '陷阱卡';
    return '未知';
  }
}

// 初始化卡牌库
const library = new CardLibrary();

// 全局函数
function selectAllCards() {
  library.selectAll();
}

function clearSelection() {
  library.clearSelection();
}

function exportSelected() {
  library.exportSelected();
}

function exportByArchetype() {
  library.exportByArchetype();
}

function viewCardDetail(cardId) {
  const card = library.cards.find(c => c.id === cardId);
  if (!card) return;

  const safeId = numericId(card.id);
  const modal = document.createElement('div');
  modal.className = 'modal show';
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h3>${escapeHtml(card.name)}</h3>
        <button class="modal-close" onclick="this.closest('.modal').remove()">×</button>
      </div>
      <div class="modal-body">
        <div style="text-align: center; margin-bottom: 20px;">
          <img src="${card.imageBase64 || CARD_PLACEHOLDER}" 
               style="max-width: 100%; max-height: 400px; border-radius: 8px;">
        </div>
        <div>
          <p><strong>卡片ID：</strong>${safeId}</p>
          <p><strong>名称：</strong>${escapeHtml(card.name)}</p>
          <p><strong>字段：</strong>${escapeHtml(card.archetype || '泛用')}</p>
          <p><strong>类型：</strong>${library.getTypeName(card.type)}</p>
          ${card.type & 1 ? `
            <p><strong>等级：</strong>${Number(card.level) || 0}</p>
            <p><strong>攻击力/守备力：</strong>${Number(card.atk) || 0} / ${Number(card.def) || 0}</p>
          ` : ''}
          ${card.description ? `<p><strong>描述：</strong>${escapeHtml(card.description)}</p>` : ''}
          <p><strong>创建时间：</strong>${escapeHtml(new Date(card.createdAt).toLocaleString())}</p>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="editCard(${safeId})">✏️ 编辑</button>
        <button class="btn btn-primary" onclick="downloadSingleCard(${safeId})">📥 下载</button>
        <button class="btn btn-danger" onclick="library.deleteCard(${safeId}); this.closest('.modal').remove()">
          🗑️ 删除
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
}

function editCard(cardId) {
  const card = library.cards.find(c => c.id === cardId);
  if (!card) return;

  navigateTo('card-maker');
  
  // 重置步骤
  state.currentStep = 1;
  updateStepDisplay();
  
  // 填充基本信息
  document.getElementById('cardId').value = card.id;
  document.getElementById('cardName').value = card.name;
  document.getElementById('cardArchetype').value = card.archetype || '';
  document.getElementById('cardType').value = card.type;
  
  // TYPE_MONSTER 是位掩码：效果怪兽为 0x21，用 === 1 判断会漏掉所有非通常怪兽
  if (card.type & 1) {
    document.getElementById('cardRace').value = card.race || 1;
    document.getElementById('cardAttribute').value = card.attribute || 1;
    document.getElementById('cardLevel').value = card.level || 4;
    document.getElementById('cardAtk').value = card.atk || 0;
    document.getElementById('cardDef').value = card.def || 0;
  }
  
  if (card.description) {
    document.getElementById('cardDesc').value = card.description;
  }

  // 恢复效果
  if (card.scriptMethod === 'visual' && card.wizardEffects && card.effectConfig) {
    state.scriptMethod = 'visual';
    state.currentWizardIndex = 0;
    state.effectConfig = structuredClone(card.effectConfig);
    state.wizardEffects = structuredClone(card.wizardEffects);
    state.selectedEffects = state.wizardEffects.slice(0, state.effectConfig.totalEffects);
    renderWizardStep();
    compileLuaPreview();
  } else if (card.effects && card.scriptMethod === 'visual') {
    state.selectedEffects = card.effects;
    state.scriptMethod = 'visual';
  } else if (card.scriptCode) {
    state.manualScript = card.scriptCode;
    state.scriptMethod = 'manual';
  }

  // 恢复图片
  if (card.imageBase64) {
    state.imageBase64 = card.imageBase64;
    state.uploadedImage = true;
  }

  showNotification('卡片数据已加载，可以开始编辑', 'success');
  if (typeof markCardSaved === 'function') {
    markCardSaved();
  }
}

// ========== 卡库导出：服务端优先，本地打包兜底 ==========

// 卡库里每张卡只存了合成后的缩略图。导出当前正在编辑的这张卡时，
// 用离屏重绘取 2 倍高清卡面，与 output.js 的单卡导出保持同一规格。
async function hiResCardFace(card) {
  if (!card) return null;
  if (!state.cardData || Number(state.cardData.id) !== Number(card.id)) return null;
  if (!state.renderer || typeof state.renderer.renderOffscreen !== 'function') return null;

  try {
    const offscreen = await state.renderer.renderOffscreen(card, state.uploadedImageElement || null, 2);
    return await state.renderer.exportBlob(offscreen);
  } catch (error) {
    console.warn('高清卡面重绘失败，改用卡库快照:', error);
    return null;
  }
}

// 卡库快照是 JPEG，转成真正的 PNG 再放进 pics/
async function cardFacePngBlob(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;

  try {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return await new Promise(resolve => canvas.toBlob(blob => resolve(blob), 'image/png'));
  } catch (error) {
    console.warn('卡库快照转 PNG 失败，跳过卡图:', error);
    return null;
  }
}

// 与 output.js 的 !setname 行同口径
function buildStringsConfFromCards(cards) {
  const seen = new Set();
  const lines = [];

  cards.forEach(card => {
    if (!card.setcode || !card.archetype) return;
    const hex = String(card.setcode).startsWith('0x')
      ? String(card.setcode)
      : '0x' + Number(card.setcode).toString(16);
    if (seen.has(hex)) return;
    seen.add(hex);
    lines.push('!setname ' + hex + ' ' + card.archetype);
  });

  return lines.length > 0 ? lines.join('\n') + '\n' : null;
}

function placeholderScriptFor(card) {
  return [
    '--[[',
    '卡片名称: ' + (card.name || ''),
    '卡片ID: ' + card.id,
    '说明: 卡牌库记录中没有脚本，此处为占位脚本；请在制卡器中重新生成效果脚本后再导出。',
    ']]',
    'local s,id,o=GetID()',
    'function s.initial_effect(c)',
    'end',
    ''
  ].join('\n');
}

// 没有本地服务时（手机端 Capacitor 就是这种环境）在浏览器内打出同样的目录结构
async function buildLibraryPackage(cards, options = {}) {
  if (typeof window.JSZip !== 'function') throw new Error('JSZip 依赖库未就绪');
  if (!state.cdbManager) throw new Error('本地 CDB 引擎未就绪');

  const zip = new window.JSZip();
  const single = options.singleCard === true;
  const cdbBinary = await state.cdbManager.buildMergedCdbBuffer(cards);
  zip.file(single ? cards[0].id + '.cdb' : 'cards.cdb', cdbBinary);

  if (!single) {
    zip.file('pack.json', JSON.stringify({
      name: options.packName || '自定义扩展卡包',
      author: '游戏王AI制卡器',
      version: '2.6.0',
      description: '由卡牌库导出的扩展卡包 (共 ' + cards.length + ' 张卡片)',
      id: 'custom_pack_' + cards[0].id,
      cards_count: cards.length
    }, null, 2));
  }

  const stringsConf = buildStringsConfFromCards(cards);
  if (stringsConf) zip.file('strings.conf', stringsConf);

  for (const card of cards) {
    zip.file('script/c' + card.id + '.lua', card.scriptCode || placeholderScriptFor(card));

    const face = (single && options.faceBlob) ? options.faceBlob : await cardFacePngBlob(card.imageBase64);
    if (face) zip.file('pics/' + card.id + '.png', face);
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

// 只有服务端确实不在（连接失败 / 接口缺失）才降级，数据被拒绝时如实报错
async function requestLibraryPackage(pathname, formData, buildFallback) {
  let response;
  try {
    response = await fetch(pathname, { method: 'POST', body: formData });
  } catch (networkError) {
    return { blob: await buildFallback(), via: '本地打包' };
  }

  if (!response.ok) {
    if (response.status === 404 || response.status === 405 || response.status === 501) {
      return { blob: await buildFallback(), via: '本地打包' };
    }

    let message = '导出接口返回 ' + response.status;
    try {
      const detail = await response.json();
      if (detail && detail.error) message = detail.error;
    } catch (ignored) {
      // 非 JSON 响应时保留状态码提示
    }
    throw new Error(message);
  }

  return { blob: await response.blob(), via: '服务端' };
}

async function downloadSingleCard(cardId) {
  const card = library.cards.find(c => c.id === cardId);
  if (!card) return;

  showLoading(true, '正在打包卡片文件...');

  try {
    // 正在编辑的这张卡能离屏重绘出高清卡面，随请求带上以替代库里的缩略图
    const face = await hiResCardFace(card);

    const formData = new FormData();
    formData.append('card', JSON.stringify(card));
    if (face) formData.append('image', face, 'face.png');

    const { blob, via } = await requestLibraryPackage(
      '/api/export-single-card',
      formData,
      () => buildLibraryPackage([card], { singleCard: true, faceBlob: face })
    );

    triggerBrowserDownload(blob, `YGOPro_Exp_${card.id}_${sanitizeFilename(card.name || 'card')}.zip`);
    showNotification(`✅ 卡片文件已下载（${via}）`, 'success');
  } catch (error) {
    console.error('Download error:', error);
    showNotification('下载失败：' + error.message, 'error');
  } finally {
    showLoading(false);
  }
}

function exportAllCards() {
  library.exportAll();
}

function importCards() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = (e) => {
    const file = e.target.files[0];
    if (file) {
      library.importCards(file);
    }
  };
  input.click();
}

async function clearAllData() {
  const confirmed1 = await mobileEnhancements.showConfirm(
    '⚠️ 警告：这将删除所有卡片数据，且无法恢复！\n\n确定要继续吗？',
    '清除所有数据'
  );
  if (confirmed1) {
    const confirmed2 = await mobileEnhancements.showConfirm(
      '再次确认：真的要删除所有数据吗？',
      '最终确认'
    );
    if (confirmed2) {
      localStorage.removeItem('yugioh_cards');
      localStorage.removeItem('yugioh_settings');
      library.cards = [];
      library.filteredCards = [];
      library.selectedCards.clear();
      library.updateStats();
      library.renderCards();
      showNotification('所有数据已清除', 'success');
    }
  }
}
