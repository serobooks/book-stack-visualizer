/**
 * Vercel Serverless Function: GET / POST /api/lookup
 * - GET 조회 성공 시 Vercel Edge CDN 캐시(24시간)를 활성화해 API 호출 한도를 절약합니다.
 * - 서버 환경변수 NL_API_KEY(국립중앙도서관)와 GOOGLE_BOOKS_API_KEY(선택)를 안전하게 주입합니다.
 */

import os from 'node:os';
import path from 'node:path';
import { BookLookupService } from '../src/server/lookupService.js';

// 웜 인스턴스 간 캐시 공유용 싱글톤 인스턴스 (/tmp + 메모리 캐시)
const defaultService = new BookLookupService({
  cacheFile: path.join(os.tmpdir(), 'book-stack-visualizer-cache.json'),
});

/**
 * 테스트 주입 가능한 Vercel Fetch 핸들러 생성기
 * @param {{ lookupService?: BookLookupService }} [options]
 */
export function createLookupHandler({ lookupService = defaultService } = {}) {
  return {
    async fetch(request) {
      if (request.method !== 'GET' && request.method !== 'POST') {
        return Response.json(
          { error: '허용되지 않는 HTTP 메서드입니다.' },
          { status: 405, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      try {
        const url = new URL(request.url);
        let queryParams;
        let forceRefresh = false;

        if (request.method === 'GET') {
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
          const body = await request.json().catch(() => ({}));
          queryParams = {
            title: body.title || '',
            author: body.author || '',
            publisher: body.publisher || '',
            isbn: body.isbn || '',
          };
          forceRefresh = Boolean(body.forceRefresh);
        }

        const result = await lookupService.lookupBook(queryParams, {
          nlApiKey: (process.env.NL_API_KEY || '').trim(),
          googleApiKey: (process.env.GOOGLE_BOOKS_API_KEY || '').trim(),
          forceRefresh,
        });

        const cacheControl =
          request.method === 'GET' && !forceRefresh && result.source !== 'not-found'
            ? 'public, s-maxage=86400, stale-while-revalidate=604800'
            : 'no-store';

        return Response.json(result, {
          status: 200,
          headers: { 'Cache-Control': cacheControl },
        });
      } catch (error) {
        return Response.json(
          { error: error.message || '도서 조회 중 오류가 발생했습니다.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    },
  };
}

export default createLookupHandler();
