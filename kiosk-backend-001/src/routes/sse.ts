import { Env } from '../types';

export async function handleSSE(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  // GET /api/sse/serving?since=ISO_STRING - 서빙화면 폴링
  if (request.method === 'GET' && url.pathname === '/api/sse/serving') {
    const since = url.searchParams.get('since') ?? new Date(0).toISOString();

    const { results } = await env.kiosk_db_001
      .prepare(`
        SELECT o.*, ut.color_hsl
        FROM orders o
        LEFT JOIN user_tokens ut ON o.user_token_id = ut.id
        WHERE o.status = 'paid' AND o.created_at > ?
        ORDER BY o.created_at ASC
      `)
      .bind(since)
      .all();

    return json({ orders: results, timestamp: new Date().toISOString() });
  }

  // POST /api/sse/notify - KV에 이벤트 기록
  if (request.method === 'POST' && url.pathname === '/api/sse/notify') {
    const body = await request.json() as { order_id: number; table_id: number };
    await env.kiosk_kv_001.put(
      `sse_event:${Date.now()}`,
      JSON.stringify({ order_id: body.order_id, table_id: body.table_id }),
      { expirationTtl: 60 }
    );
    return json({ ok: true });
  }

  return json({ error: 'Not Found' }, 404);
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}
