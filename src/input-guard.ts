/**
 * 面向本地服务的输入加固：文件名分量、卡片 ID、请求来源、外部端点。
 *
 * 服务监听在 localhost，但用户浏览器中打开的任意网页都能向它发跨站请求，
 * 因此所有会进入文件系统或出网的参数都要先过这里。
 */

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_COMPONENT_LENGTH = 80;

/** YGOPro 的卡片 ID 是 32 位无符号整数 */
export const MAX_CARD_ID = 0xffffffff;

/** 把用户文本压成单个安全的路径分量：剔除分隔符、上跳序列与控制字符。 */
export function sanitizePathComponent(input: unknown, fallback = 'card'): string {
  const raw = String(input ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  // 逐段剥掉上跳序列，使 ".." / "..." 一类输入无法逃出目标目录
  const collapsed = raw.replace(/\.{2,}/g, '_');
  // Windows 会忽略分量结尾的点与空格，这里主动归一
  const withoutTrailingDots = collapsed.replace(/[. ]+$/g, '');

  if (!withoutTrailingDots || WINDOWS_RESERVED.test(withoutTrailingDots)) {
    return fallback;
  }

  return withoutTrailingDots.slice(0, MAX_COMPONENT_LENGTH);
}

/** 校验并归一化卡片 ID；非法输入返回 null，由调用方给出 400。 */
export function parseCardId(input: unknown): number | null {
  const value = typeof input === 'string' ? Number(input) : input;
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > MAX_CARD_ID) {
    return null;
  }
  return value;
}

const LOOPBACK_HOSTS = new Set(['localhost', '::1']);

/** 单张卡面 dataURL 解码上限，防止畸形数据撑爆内存 */
export const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

const IMAGE_DATA_URL = /^data:image\/(png|jpe?g|webp);base64,([a-z0-9+/=]+)$/i;

/**
 * 解码前端存进卡库的卡面 dataURL。
 * 只接受 png/jpeg/webp 三类位图，其余一律当作无图处理。
 */
export function decodeImageDataURL(raw: unknown): Buffer | null {
  if (typeof raw !== 'string') return null;
  const match = IMAGE_DATA_URL.exec(raw.trim());
  if (!match) return null;

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) return null;
  return buffer;
}

/** 只信任来自本机页面与 Capacitor 容器的请求，拒绝任意站点发起的跨站调用。 */
export function isTrustedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) {
    // 无 Origin 头的非浏览器调用（CLI、健康探针）保持可用
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  if (parsed.protocol === 'capacitor:') return true;

  const localHosts = new Set(LOOPBACK_HOSTS);
  if (hostHeader) {
    localHosts.add(new URL(`http://${hostHeader}`).hostname);
  }

  return (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'file:') &&
    localHosts.has(parsed.hostname)
  );
}

/**
 * AI 端点由用户在设置页填入，服务端会替它发请求。
 * 这里拒绝非 http(s) 协议与内网/元数据地址，避免本机服务被当作探测内网的跳板。
 */
export function isSafeAiEndpoint(endpoint: unknown): boolean {
  const raw = String(endpoint ?? '').trim();
  if (!raw) return false;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!host) return false;
  // 回环地址放行：本机跑 Ollama / LM Studio 等本地模型是这个工具的正当用法
  if (LOOPBACK_HOSTS.has(host) || /^127\./.test(host)) return true;
  if (host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (/^169\.254\./.test(host)) return false; // 链路本地与云厂商元数据
  if (/^10\./.test(host)) return false;
  if (/^192\.168\./.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  if (/^0\./.test(host)) return false;
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) return false; // IPv6 唯一本地地址
  if (/^fe80:/i.test(host)) return false; // IPv6 链路本地

  return true;
}
