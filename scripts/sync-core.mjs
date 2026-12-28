/**
 * Vercel 정적 배포용 빌드 스크립트
 * 브라우저와 Node.js가 공유하는 src/core/*.js 모듈을 public/core/로 동기화합니다.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const srcCoreDir = path.join(rootDir, 'src', 'core');
const destCoreDir = path.join(rootDir, 'public', 'core');

async function syncCoreModules() {
  await fs.rm(destCoreDir, { recursive: true, force: true });
  await fs.mkdir(destCoreDir, { recursive: true });

  const entries = await fs.readdir(srcCoreDir, { withFileTypes: true });
  const jsFiles = entries.filter((e) => e.isFile() && e.name.endsWith('.js'));

  for (const file of jsFiles) {
    await fs.copyFile(
      path.join(srcCoreDir, file.name),
      path.join(destCoreDir, file.name),
    );
  }

  console.log(`✅ 공용 코어 모듈 ${jsFiles.length}개를 public/core/로 동기화했습니다.`);
}

syncCoreModules().catch((err) => {
  console.error('❌ 코어 모듈 동기화 실패:', err);
  process.exit(1);
});
