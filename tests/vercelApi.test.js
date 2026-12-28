import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import healthHandler from '../api/health.js';
import configHandler from '../api/config.js';
import { createLookupHandler } from '../api/lookup.js';
import { BookLookupService } from '../src/server/lookupService.js';

describe('Vercel 서버리스 API 핸들러 테스트 (api/*)', () => {
  it('/api/health 핸들러가 정상 JSON 응답을 반환한다', async () => {
    const res = await healthHandler.fetch(new Request('https://example.vercel.app/api/health'));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.runtime, 'vercel');
  });

  it('/api/config 핸들러는 환경변수 키 유무를 반환하고 POST 수정을 403으로 차단한다', async () => {
    const prevKey = process.env.NL_API_KEY;
    process.env.NL_API_KEY = 'VERCEL_SECRET_KEY_5678';
    try {
      const getRes = await configHandler.fetch(
        new Request('https://example.vercel.app/api/config', { method: 'GET' }),
      );
      assert.equal(getRes.status, 200);
      const data = await getRes.json();
      assert.equal(data.hasNlApiKey, true);
      assert.equal(data.serverManaged, true);
      assert.ok(data.maskedNlApiKey.endsWith('5678'));

      const postRes = await configHandler.fetch(
        new Request('https://example.vercel.app/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nlApiKey: 'NEW' }),
        }),
      );
      assert.equal(postRes.status, 403);
    } finally {
      if (prevKey === undefined) {
        delete process.env.NL_API_KEY;
      } else {
        process.env.NL_API_KEY = prevKey;
      }
    }
  });

  it('/api/lookup 핸들러가 GET과 POST 조회를 모두 지원하고 성공 시 s-maxage 캐시 헤더를 반환한다', async () => {
    const mockService = new BookLookupService({
      cacheFile: null,
      fetchImpl: async () => ({
        ok: true,
        async text() {
          return `<rss><channel><item>
            <dc:title>コンビニ人間</dc:title>
            <dc:creator>村田沙耶香</dc:creator>
            <dc:extent>164p ; 15cm</dc:extent>
          </item></channel></rss>`;
        },
      }),
    });

    const handler = createLookupHandler({ lookupService: mockService });

    const getRes = await handler.fetch(
      new Request(
        'https://example.vercel.app/api/lookup?title=%E3%82%B3%E3%83%B3%E3%83%93%E3%83%8B%E4%BA%BA%E9%96%93',
      ),
    );
    assert.equal(getRes.status, 200);
    assert.match(getRes.headers.get('cache-control') || '', /s-maxage=/);
    const getBody = await getRes.json();
    assert.equal(getBody.pages, 164);
    assert.equal(getBody.heightMm, 150);
    assert.equal(getBody.source, 'ndl-search');

    const postRes = await handler.fetch(
      new Request('https://example.vercel.app/api/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'コンビニ人間' }),
      }),
    );
    assert.equal(postRes.status, 200);
    const postBody = await postRes.json();
    assert.equal(postBody.pages, 164);
  });
});
