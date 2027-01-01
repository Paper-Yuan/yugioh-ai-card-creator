// 从 TS 的 EFFECT_MODULES 导出 JSON 供 Go 服务 embed 使用。
// 用法（仓库根目录）：npx tsx poc/go-server/gen/export-modules.mjs
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EFFECT_MODULES } from '../../../src/script-modules/module-library.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');
const outDir = join(here, '..', 'assets');
mkdirSync(outDir, { recursive: true });

const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
writeFileSync(join(outDir, 'modules.json'), JSON.stringify(EFFECT_MODULES));
writeFileSync(join(outDir, 'version.txt'), String(pkg.version ?? 'unknown'));

console.log(`exported ${EFFECT_MODULES.length} modules, version ${pkg.version}`);
