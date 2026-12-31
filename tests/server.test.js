import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createAppServer } from '../src/server/server.js';
import { BookLookupService } from '../src/server/lookupService.js';

describe('로컬 웹 앱 HTTP 서버 통합 테스트 (server)', () => {
  let tempDir;
  let server;
  let baseUrl;

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'book-stack-server-test-'));
    const mockService = new BookLookupService({
      cacheFile: path.join(tempDir, 'cache.json'),
      fetchImpl: async () => ({
        ok: true,
        async json() {
          return {
            docs: [
              {
                TITLE: '시대예보: 수고인류의 시간',
                AUTHOR: '송길영',
                PUBLISHER: '교보문고',
                EA_ISBN: '9791170611000',
                PAGE: '328쪽',
                BOOK_SIZE: '148*222mm',
              },
            ],
          };
        },
      }),
    });

    server = createAppServer({
      dataDir: tempDir,
      lookupService: mockService,
    });

    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('헬스 체크 및 메인 HTML, 공유 core ESM 모듈을 정상 서빙한다', async () => {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.status, 'ok');

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('책으로 탑 쌓기'));

    const coreRes = await fetch(`${baseUrl}/core/csvParser.js`);
    assert.equal(coreRes.status, 200);
    assert.match(coreRes.headers.get('content-type') || '', /javascript/);
  });

  it('링크 미리보기용 Open Graph 메타 태그와 /og-image.jpg 섬네일 이미지를 정상 서빙한다', async () => {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();

    assert.match(html, /<meta\s+name="description"\s+content="[^"]+"/i);
    assert.match(html, /<meta\s+property="og:type"\s+content="website"/i);
    assert.match(html, /<meta\s+property="og:title"\s+content="책으로 탑 쌓기 — 독서 아카이브"/i);
    assert.match(html, /<meta\s+property="og:description"\s+content="[^"]+"/i);
    assert.match(
      html,
      /<meta\s+property="og:url"\s+content="https:\/\/book-stack-visualizer\.vercel\.app\/"/i,
    );
    assert.match(
      html,
      /<meta\s+property="og:image"\s+content="https:\/\/book-stack-visualizer\.vercel\.app\/og-image\.jpg"/i,
    );
    assert.match(html, /<meta\s+property="og:image:width"\s+content="1200"/i);
    assert.match(html, /<meta\s+property="og:image:height"\s+content="630"/i);
    assert.match(html, /<meta\s+name="twitter:card"\s+content="summary_large_image"/i);

    const imgRes = await fetch(`${baseUrl}/og-image.jpg`);
    assert.equal(imgRes.status, 200);
    assert.match(imgRes.headers.get('content-type') || '', /image\/jpeg/);
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    assert.ok(imgBuf.length > 10_000, 'OG 이미지 크기가 비정상적으로 작습니다');
  });

  it('API 키 저장 후 /api/lookup 요청으로 도서 쪽수와 판형을 반환한다', async () => {
    const saveRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nlApiKey: 'DEMO_CERT_KEY_1234' }),
    });
    assert.equal(saveRes.status, 200);

    const cfg = await fetch(`${baseUrl}/api/config`).then((r) => r.json());
    assert.equal(cfg.hasNlApiKey, true);
    assert.ok(cfg.maskedNlApiKey.endsWith('1234'));

    const meta = await fetch(`${baseUrl}/api/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '시대예보: 수고인류의 시간', author: '송길영' }),
    }).then((r) => r.json());

    assert.equal(meta.pages, 328);
    assert.equal(meta.heightMm, 222);
    assert.equal(meta.source, 'nl-seoji');
  });

  it('상위 디렉토리 경로 이탈 요청을 403으로 차단한다', async () => {
    const { port } = server.address();
    const statusCode = await new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: '/core/..%2f..%2fpackage.json' }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
        .on('error', reject);
    });
    assert.equal(statusCode, 403);
  });

  it('GET /api/lookup 요청으로 조회하고 성공 시 CDN 캐시 헤더를 설정한다', async () => {
    const res = await fetch(
      `${baseUrl}/api/lookup?title=${encodeURIComponent('시대예보: 수고인류의 시간')}&author=${encodeURIComponent('송길영')}`,
    );
    assert.equal(res.status, 200);
    const cacheControl = res.headers.get('cache-control') || '';
    assert.match(cacheControl, /s-maxage=/);
    const data = await res.json();
    assert.equal(data.pages, 328);
  });

  it('환경변수 NL_API_KEY가 설정된 공개 배포 모드에서는 serverManaged를 반환하고 키 덮어쓰기를 403 차단한다', async () => {
    const prevKey = process.env.NL_API_KEY;
    process.env.NL_API_KEY = 'SERVER_ENV_KEY_9999';
    try {
      const cfg = await fetch(`${baseUrl}/api/config`).then((r) => r.json());
      assert.equal(cfg.hasNlApiKey, true);
      assert.equal(cfg.serverManaged, true);

      const postRes = await fetch(`${baseUrl}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nlApiKey: 'HACKED_KEY' }),
      });
      assert.equal(postRes.status, 403);
    } finally {
      if (prevKey === undefined) {
        delete process.env.NL_API_KEY;
      } else {
        process.env.NL_API_KEY = prevKey;
      }
    }
  });
});
