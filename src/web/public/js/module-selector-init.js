/**
 * Phase 1A: 效果选择器初始化脚本
 * 连接新的模块选择器到现有的效果向导系统
 */

// 全局模块选择器实例
let moduleSelectorManager = null;
let conditionalDisplayManager = null;
let parameterValidator = null;

// 两种选择方式共用向导中的真实动作 ID 与可选范围。
function wizardModules() {
  return Array.from(document.getElementById('wizardAction').options, option => ({
    id: option.value, name: option.textContent.trim(), nameEn: option.value,
    description: option.closest('optgroup')?.label || '基础效果',
    tags: option.value.split('_')
  }));
}

/**
 * 初始化效果模块选择器（页面加载后调用）
 */
function initializeModuleSelector() {
  const container = document.getElementById('enhancedModuleSelectorContainer');
  if (!container) {
    console.warn('模块选择器容器未找到，跳过初始化');
    return;
  }

  // 创建模块选择器实例
  moduleSelectorManager = new ModuleSelectorManager(wizardModules(), container);
  
  // 设置模块选择回调
  moduleSelectorManager.onModuleSelected = function(moduleId) {
    console.log('选择了模块:', moduleId);
    
    loadModuleParameters(moduleId);
    toggleModuleSelector();
  };

  // 初始化条件显示管理器
  conditionalDisplayManager = new ConditionalDisplayManager();
  
  // 初始化参数验证器
  parameterValidator = new ParameterValidator();

  console.log('✅ 模块选择器初始化完成');
}

/**
 * 切换模块选择器显示模式
 */
function toggleModuleSelector() {
  const enhancedContainer = document.getElementById('enhancedModuleSelectorContainer');
  const legacySelector = document.getElementById('legacyActionSelector');
  
  if (!enhancedContainer || !legacySelector) return;

  const isEnhancedVisible = enhancedContainer.style.display !== 'none';
  
  if (isEnhancedVisible) {
    // 切换到传统模式
    enhancedContainer.style.display = 'none';
    legacySelector.style.display = 'block';
    console.log('切换到传统选择器');
  } else {
    // 切换到增强模式
    enhancedContainer.style.display = 'block';
    legacySelector.style.display = 'none';
    console.log('切换到模块选择器');
    
    // 首次显示时初始化
    if (!moduleSelectorManager) {
      initializeModuleSelector();
    }
  }
}

/**
 * 加载模块参数配置
 * @param {string} moduleId - 模块ID
 */
function loadModuleParameters(moduleId) {
  const select = document.getElementById('wizardAction');
  if (!wizardModules().some(item => item.id === moduleId)) return;
  select.value = moduleId;
  select.dispatchEvent(new Event('change'));
}

/**
 * 示例：快捷数值按钮使用
 */
function setupQuickValueButtons() {
  // 为攻击力/守备力字段添加快捷按钮
  const atkInput = document.getElementById('param_token_atk');
  if (atkInput) {
    const container = atkInput.closest('.param-field');
    if (container) {
      const quickButtonsHtml = QuickValueManager.renderQuickButtons(
        [0, 500, 1000, 1500, 2000, 2500, 3000],
        'param_token_atk'
      );
      
      const wrapper = document.createElement('div');
      wrapper.className = 'quick-values';
      wrapper.innerHTML = quickButtonsHtml;
      
      atkInput.parentNode.insertBefore(wrapper, atkInput.nextSibling);
    }
  }
}

/**
 * 页面加载后自动初始化
 */
if (typeof document !== 'undefined') {
  // 等待 DOM 加载完成
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      console.log('📦 Phase 1A 效果选择器准备就绪');
      // 不自动初始化，等待用户点击"切换到模块选择器"按钮
    });
  } else {
    console.log('📦 Phase 1A 效果选择器准备就绪');
  }
}

// 导出供全局使用
window.initializeModuleSelector = initializeModuleSelector;
window.toggleModuleSelector = toggleModuleSelector;
window.loadModuleParameters = loadModuleParameters;
