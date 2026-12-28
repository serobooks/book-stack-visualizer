/**
 * Vercel Serverless Function: GET /api/health
 */

export default {
  async fetch() {
    return Response.json(
      {
        status: 'ok',
        service: 'book-stack-visualizer',
        runtime: 'vercel',
      },
      {
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  },
};
