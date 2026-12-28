/**
 * Vercel Serverless Function: GET /api/config
 * 공개 배포 환경에서는 Vercel 환경변수(NL_API_KEY)로만 API 키를 관리하며,
 * 외부 방문자의 키 덮어쓰기(POST)는 403으로 차단합니다.
 */

export default {
  async fetch(request) {
    if (request.method === 'GET') {
      const key = (process.env.NL_API_KEY || '').trim();
      return Response.json(
        {
          hasNlApiKey: key.length > 0,
          maskedNlApiKey:
            key.length > 4 ? `${'•'.repeat(Math.min(12, key.length - 4))}${key.slice(-4)}` : '',
          serverManaged: true,
        },
        {
          headers: { 'Cache-Control': 'no-store' },
        },
      );
    }

    if (request.method === 'POST') {
      return Response.json(
        {
          error: '배포 환경에서는 Vercel 환경변수(NL_API_KEY)로만 API 키를 관리합니다.',
        },
        {
          status: 403,
          headers: { 'Cache-Control': 'no-store' },
        },
      );
    }

    return Response.json(
      { error: '허용되지 않는 HTTP 메서드입니다.' },
      { status: 405, headers: { 'Cache-Control': 'no-store' } },
    );
  },
};
