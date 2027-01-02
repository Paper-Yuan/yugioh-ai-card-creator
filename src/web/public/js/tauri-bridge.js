// Tauri 2 桌面壳兼容桥：在 WebView 环境中提供与 Electron 等价的 window.electronAPI
(function () {
  const tauri = window.__TAURI__;
  if (!tauri) return;
  const invoke =
    (tauri.core && tauri.core.invoke) ||
    (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
  if (typeof invoke !== 'function') return;

  window.__isTauriDesktop = true;
  window.electronAPI = {
    exitApp: () => invoke('exit_app'),
    minimize: () => invoke('minimize_window')
  };

  // Rust 侧拦截窗口关闭后调用，复用应用内的未保存确认弹窗
  window.__tauriRequestExit = () => {
    if (typeof window.requestAppExit === 'function') {
      window.requestAppExit(true);
    }
  };

  const isLocalHost = (host) => host === 'localhost' || host === '127.0.0.1';
  const isExternalUrl = (url) => {
    try {
      const parsed = new URL(url);
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !isLocalHost(parsed.hostname);
    } catch (e) {
      return false;
    }
  };
  const openExternal = (url) => {
    invoke('open_external', { url }).catch(() => {});
  };

  // 外链交给系统浏览器打开
  document.addEventListener(
    'click',
    (e) => {
      const anchor = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!anchor) return;
      const url = anchor.href || anchor.getAttribute('href') || '';
      if (!isExternalUrl(url)) return;
      e.preventDefault();
      openExternal(url);
    },
    true
  );

  const originalOpen = window.open;
  window.open = function (url) {
    if (url && isExternalUrl(String(url))) {
      openExternal(String(url));
      return null;
    }
    return originalOpen ? originalOpen.apply(window, arguments) : null;
  };
})();
