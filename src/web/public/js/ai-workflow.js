// AI 制卡草稿只在本页保留，确认后才写入卡包。
const aiField = id => document.getElementById(id);
let aiRequest = null;
let aiDraft = null;
let aiOpener;

function updateAICount() {
  aiField('aiCount').textContent = aiField('aiPrompt').value.length + ' / 4000';
}

function insertAIExample() {
  const examples = {
    monster: '设计一只暗属性龙族效果怪兽，召唤成功时可以回收墓地的一张魔法卡，每回合限一次。',
    spell: '设计一张速攻魔法，除外墓地的一只怪兽，保护场上一只怪兽免遭破坏。',
    trap: '设计一张反击陷阱，丢弃一张手牌，无效对方魔法卡的发动。'
  };
  const input = aiField('aiPrompt');
  const example = examples[aiField('aiCardType').value];
  if (input.value.length + example.length > 4000) return;
  input.setRangeText(example, input.selectionStart, input.selectionEnd, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}

function showAIWorkflow() {
  aiOpener = document.activeElement;
  aiField('aiWorkflowModal').classList.add('show');
  updateAICount();
  aiField('aiPrompt').focus();
}

function setAIState(message = '') {
  aiField('aiStatus').textContent = message;
  aiField('aiResult').hidden = !aiDraft;
  aiField('aiApply').hidden = !aiDraft;
  aiField('aiStart').disabled = !!aiRequest;
  aiField('aiStart').textContent = aiRequest ? '生成中…' : aiDraft ? '重新生成' : '生成预览';
  aiField('aiCancel').textContent = aiRequest ? '停止等待' : '关闭';
  for (const el of aiField('aiWorkflowModal').querySelectorAll('textarea, select, .ai-tools button')) {
    el.disabled = !!aiRequest;
  }
}

function closeAIWorkflow() {
  aiRequest?.abort();
  aiRequest = null;
  aiDraft = null;
  setAIState();
  aiField('aiWorkflowModal').classList.remove('show');
  aiOpener?.focus();
}

aiField('aiWorkflowModal').addEventListener('input', () => {
  if (aiDraft) {
    aiDraft = null;
    setAIState();
  }
});

aiField('aiWorkflowModal').addEventListener('keydown', event => {
  if (event.key === 'Escape') closeAIWorkflow();
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !aiDraft) {
    event.preventDefault();
    startAIGeneration();
  }
});

async function startAIGeneration() {
  if (aiRequest) return;
  const prompt = aiField('aiPrompt').value.trim();
  if (!prompt) return setAIState('请先填写卡片构想。');
  const aiConfig = settings.getAIConfig();
  if (!aiConfig.apiKey) {
    closeAIWorkflow();
    navigateTo('settings');
    showNotification('请先配置 AI 密钥，构想已保留在本页。');
    return;
  }
  const cardType = aiField('aiCardType').value;
  const theme = aiField('aiTheme').value;
  const request = aiRequest = new AbortController();
  const timeout = setTimeout(() => request.abort(), 120000);
  aiDraft = null;
  setAIState('正在设计卡片属性和效果…');
  try {
    const response = await fetch('/api/ai-generate-card', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: request.signal,
      body: JSON.stringify({ prompt, cardType, theme, aiConfig })
    });
    const data = await response.json().catch(() => null);
    if (aiRequest !== request) return;
    if (!response.ok) throw new Error(data?.error || '服务暂不可用（HTTP ' + response.status + '）');
    if (!Number.isInteger(data?.type) || (data.type & 7) !== { monster: 1, spell: 2, trap: 4 }[cardType] ||
        typeof data.name !== 'string' || !data.name.trim() ||
        typeof data.description !== 'string' || !data.description.trim()) {
      throw new Error('返回的卡种不符或卡文不完整，请重新生成。');
    }
    if (cardType === 'monster' && (!Number.isInteger(Number(data.level)) ||
        data.level < 1 || data.level > (data.type & 67108864 ? 8 : 13) ||
        !Number.isFinite(Number(data.atk)) || !Number.isFinite(Number(data.def)))) {
      throw new Error('怪兽数值异常，请重新生成。');
    }
    aiField('aiName').textContent = data.name;
    aiField('aiStats').textContent = cardType === 'monster'
      ? ['怪兽', (data.type & 67108864 ? 'LINK-' : data.type & 8388608 ? '阶级 ' : '等级 ') + data.level, 'ATK ' + data.atk, data.type & 67108864 ? '' : 'DEF ' + data.def].filter(Boolean).join(' · ')
      : cardType === 'spell' ? '魔法卡' : '陷阱卡';
    aiField('aiText').textContent = [data.pendulumEffect, data.description].filter(Boolean).join('\n');
    aiDraft = data;
    aiRequest = null;
    setAIState(data.type & 67108864 ? '连接箭头将按 LINK 值预设，请在工作台确认方向。' : '');
    aiField('aiResult').scrollIntoView({ block: 'nearest' });
  } catch (error) {
    if (aiRequest !== request) return;
    aiRequest = null;
    setAIState(request.signal.aborted ? '生成超时，请重试。' : '生成失败，' + error.message);
  } finally {
    clearTimeout(timeout);
  }
}

function applyAIDraft() {
  if (!aiDraft || aiRequest) return;
  addNewCardToSet(aiDraft);
  closeAIWorkflow();
  navigateTo('card-maker');
  jumpToStep(1);
}

// AI智能推荐效果
async function suggestEffects() {
  const cardName = document.getElementById('cardName').value;
  const cardDesc = document.getElementById('cardDesc').value;
  const cardType = parseInt(document.getElementById('cardType').value);

  if (!cardName && !cardDesc) {
    showNotification('请先填写卡片名称或描述', 'error');
    return;
  }

  const aiConfig = settings.getAIConfig();
  if (!aiConfig.apiKey) {
    showNotification('请先在设置中配置AI API', 'error');
    return;
  }

  showLoading(true, 'AI正在分析并推荐效果...');

  try {
    const response = await fetch('/api/ai-suggest-effects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cardName,
        cardDesc,
        cardType,
        aiConfig
      })
    });

    if (!response.ok) {
      throw new Error('效果推荐失败');
    }

    const result = await response.json();

    if (result.effects && result.effects.length > 0) {
      // 显示推荐的效果供用户选择
      showEffectSuggestions(result.effects);
    } else {
      showNotification('未找到合适的效果推荐', 'error');
    }

  } catch (error) {
    console.error('AI suggest error:', error);
    showNotification('效果推荐失败: ' + error.message, 'error');
  } finally {
    showLoading(false);
  }
}

// 显示效果推荐
function showEffectSuggestions(effects) {
  const modal = document.createElement('div');
  modal.className = 'modal show';
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h3>🤖 AI推荐的效果</h3>
        <button class="modal-close" onclick="this.closest('.modal').remove()">×</button>
      </div>
      <div class="modal-body">
        <p style="margin-bottom: 16px; color: #666;">根据卡片信息，AI推荐以下效果：</p>
        ${effects.map((effect, index) => `
          <div style="background: #f8f9fa; padding: 12px; border-radius: 6px; margin-bottom: 12px;">
            <div style="display: flex; align-items: center; margin-bottom: 8px;">
              <input type="checkbox" id="suggest_${index}" style="margin-right: 8px;">
              <label for="suggest_${index}" style="font-weight: 600; margin: 0;">
                ${state.modules.find(m => m.id === effect.moduleId)?.name || effect.moduleId}
              </label>
            </div>
            <p style="font-size: 13px; color: #666; margin: 0;">
              ${state.modules.find(m => m.id === effect.moduleId)?.description || ''}
            </p>
          </div>
        `).join('')}
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="this.closest('.modal').remove()">取消</button>
        <button class="btn btn-primary" onclick="applySuggestedEffects(${JSON.stringify(effects).replace(/"/g, '&quot;')})">
          应用选中的效果
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
}

// 应用推荐的效果
function applySuggestedEffects(effects) {
  const modal = event.target.closest('.modal');
  const selected = [];

  effects.forEach((effect, index) => {
    const checkbox = document.getElementById(`suggest_${index}`);
    if (checkbox && checkbox.checked) {
      selected.push(effect);
    }
  });

  if (selected.length === 0) {
    showNotification('请至少选择一个效果', 'error');
    return;
  }

  // 添加到已选效果
  selected.forEach(effect => {
    state.selectedEffects.push({
      moduleId: effect.moduleId,
      parameters: effect.parameters || {},
      order: state.selectedEffects.length
    });
  });

  renderSelectedEffects();
  modal.remove();
  showNotification(`已添加 ${selected.length} 个效果`, 'success');
}

// 在步骤3中添加AI推荐按钮
document.addEventListener('DOMContentLoaded', () => {
  const step3 = document.querySelector('[data-step="3"]');
  if (step3) {
    const selectedEffectsHeader = step3.querySelector('.selected-effects h3');
    if (selectedEffectsHeader) {
      const btn = document.createElement('button');
      btn.className = 'btn btn-secondary btn-sm';
      btn.style.marginLeft = '12px';
      btn.textContent = '🤖 AI推荐';
      btn.onclick = suggestEffects;
      selectedEffectsHeader.appendChild(btn);
    }
  }
});
