/**
 * 准备 Tauri sidecar：把当前 Node 可执行文件复制为 Tauri 约定的文件名
 * (src-tauri/binaries/node-<target-triple>.exe)，打包时随 externalBin 一起分发。
 */
import fs from 'fs';
import path from 'path';

const targetTriple = process.env.TAURI_TARGET_TRIPLE || 'x86_64-pc-windows-msvc';
const destDir = path.join('src-tauri', 'binaries');
const dest = path.join(destDir, `node-${targetTriple}.exe`);

fs.mkdirSync(destDir, { recursive: true });

const src = process.execPath;
const needCopy = !fs.existsSync(dest) || fs.statSync(dest).size !== fs.statSync(src).size;
if (needCopy) {
  fs.copyFileSync(src, dest);
  console.log(`[tauri] 已复制 Node sidecar: ${src} -> ${dest}`);
} else {
  console.log(`[tauri] Node sidecar 已就绪: ${dest}`);
}
