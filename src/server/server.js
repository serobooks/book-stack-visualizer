/**
 * 책탑 시각화 로컬 웹 앱 HTTP 서버
 * - 정적 웹 파일(public/) 및 공유 순수 모듈(src/core/) 서빙
 * - 국립중앙도서관 / openBD / 일본 국립국회도서관(NDL) / Open Library / Google Books 프록시 + 캐시 제공
 * - 환경변수(NL_API_KEY)가 설정된 공개 배포 모드에서는 서버 키 덮어쓰기를 차단합니다.
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BookLookupService } from './lookupService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '../..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

/**
 * JSON 응답 전송 헬퍼
 */
function sendJson(res, statusCode, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

/**
 * 요청 본문 JSON 파싱 헬퍼 (최대 5MB 제한)
 */
async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 5 * 1024 * 1024) {
      throw new Error('요청 본문이 너무 큽니다.');
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : {};
}

/**
 * API 키 설정 읽기 (서버 환경변수 NL_API_KEY 우선, 없으면 로컬 data/config.json 참조)
 */
async function readConfig(configFile) {
  const envKey = (process.env.NL_API_KEY || '').trim();
  if (envKey) {
    return { nlApiKey: envKey, serverManaged: true };
  }

  try {
    const raw = await fs.readFile(configFile, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      nlApiKey: typeof parsed.nlApiKey === 'string' ? parsed.nlApiKey.trim() : '',
      serverManaged: false,
    };
  } catch {
    return { nlApiKey: '', serverManaged: false };
  }
}

/**
 * 로컬 설정 파일(data/config.json) 저장
 */
async function writeConfig(configFile, config) {
  await fs.mkdir(path.dirname(configFile), { recursive: true });
  await fs.writeFile(configFile, JSON.stringify(config, null, 2), 'utf8');
}

/**
 * 안전한 정적 파일 서빙 (디렉토리 이탈 방지)
 */
async function serveStaticFile(res, baseDir, relativePath) {
  const resolvedBase = path.resolve(baseDir);
  const targetPath = path.resolve(resolvedBase, relativePath);

  if (targetPath !== resolvedBase && !targetPath.startsWith(`${resolvedBase}${path.sep}`)) {
    sendJson(res, 403, { error: '접근할 수 없는 경로입니다.' });
    return;
  }

  try {
    const stat = await fs.stat(targetPath);
    if (!stat.isFile()) {
      sendJson(res, 404, { error: '파일을 찾을 수 없습니다.' });
      return;
    }
    const ext = path.extname(targetPath).toLowerCase();
    const content = await fs.readFile(targetPath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  } catch {
    sendJson(res, 404, { error: '파일을 찾을 수 없습니다.' });
  }
}

/**
 * HTTP 서버 인스턴스 생성
 */
export function createAppServer({
  rootDir = DEFAULT_ROOT,
  dataDir = path.join(rootDir, 'data'),
  lookupService,
} = {}) {
  const publicDir = path.join(rootDir, 'public');
  const coreDir = path.join(rootDir, 'src', 'core');
  const configFile = path.join(dataDir, 'config.json');
  const service =
    lookupService ||
    new BookLookupService({
      cacheFile: path.join(dataDir, 'book-cache.json'),
    });

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(url.pathname);

    try {
      // 1. 헬스 체크
      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { status: 'ok', service: 'book-stack-visualizer', runtime: 'node' });
        return;
      }

      // 2. API 키 설정 조회 (보안을 위해 키 존재 여부와 끝 4자리 마스킹, 서버 관리 여부만 반환)
      if (req.method === 'GET' && pathname === '/api/config') {
        const cfg = await readConfig(configFile);
        const key = (cfg.nlApiKey || '').trim();
        sendJson(res, 200, {
          hasNlApiKey: key.length > 0,
          maskedNlApiKey:
            key.length > 4 ? `${'•'.repeat(Math.min(12, key.length - 4))}${key.slice(-4)}` : '',
          serverManaged: cfg.serverManaged,
        });
        return;
      }

      // 3. API 키 설정 저장 (서버 환경변수 관리 모드에서는 덮어쓰기 차단)
      if (req.method === 'POST' && pathname === '/api/config') {
        if ((process.env.NL_API_KEY || '').trim()) {
          sendJson(res, 403, {
            error: '서버 환경변수(NL_API_KEY)로 API 키가 관리되고 있어 변경할 수 없습니다.',
          });
          return;
        }
        const body = await readJsonBody(req);
        const nlApiKey = typeof body.nlApiKey === 'string' ? body.nlApiKey.trim() : '';
        await writeConfig(configFile, { nlApiKey });
        sendJson(res, 200, {
          ok: true,
          hasNlApiKey: nlApiKey.length > 0,
          serverManaged: false,
        });
        return;
      }

      // 4. 단건 도서 메타데이터 조회 (GET CDN 캐시 지원 + POST 하위 호환)
      if ((req.method === 'GET' || req.method === 'POST') && pathname === '/api/lookup') {
        const cfg = await readConfig(configFile);
        let queryParams;
        let forceRefresh = false;
        let reqNlApiKey = '';

        if (req.method === 'GET') {
          queryParams = {
            title: url.searchParams.get('title') || '',
            author: url.searchParams.get('author') || '',
            publisher: url.searchParams.get('publisher') || '',
            isbn: url.searchParams.get('isbn') || '',
          };
          forceRefresh =
            url.searchParams.get('forceRefresh') === '1' ||
            url.searchParams.get('forceRefresh') === 'true';
        } else {
          const body = await readJsonBody(req);
          queryParams = {
            title: body.title || '',
            author: body.author || '',
            publisher: body.publisher || '',
            isbn: body.isbn || '',
          };
          forceRefresh = Boolean(body.forceRefresh);
          reqNlApiKey = typeof body.nlApiKey === 'string' ? body.nlApiKey.trim() : '';
        }

        const apiKey = cfg.serverManaged ? cfg.nlApiKey : reqNlApiKey || cfg.nlApiKey || '';
        const result = await service.lookupBook(queryParams, {
          nlApiKey: apiKey,
          googleApiKey: (process.env.GOOGLE_BOOKS_API_KEY || '').trim(),
          forceRefresh,
        });

        const cacheHeader =
          req.method === 'GET' && !forceRefresh && result.source !== 'not-found'
            ? 'public, s-maxage=86400, stale-while-revalidate=604800'
            : 'no-store';

        sendJson(res, 200, result, { 'Cache-Control': cacheHeader });
        return;
      }

      // 5. 공유 core ESM 모듈 서빙 (/core/*.js -> src/core/*.js)
      if (req.method === 'GET' && pathname.startsWith('/core/')) {
        const rel = pathname.slice('/core/'.length);
        await serveStaticFile(res, coreDir, rel);
        return;
      }

      // 6. 정적 프론트엔드 파일 서빙
      if (req.method === 'GET') {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        await serveStaticFile(res, publicDir, rel);
        return;
      }

      sendJson(res, 405, { error: '허용되지 않는 HTTP 메서드입니다.' });
    } catch (error) {
      sendJson(res, 500, { error: error.message || '서버 내부 오류가 발생했습니다.' });
    }
  });
}

// 직접 실행 시 로컬 서버 시작
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const port = Number.parseInt(process.env.PORT || '3456', 10);
  const server = createAppServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`📚 책탑 시각화 앱이 실행되었습니다: http://localhost:${port}`);
  });
}
