import { Env } from '../types';

export async function handleTables(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;

  // GET /api/tables - 전체 테이블 조회
  if (method === 'GET' && url.pathname === '/api/tables') {
    const { results } = await env.kiosk_db_001
      .prepare('SELECT * FROM tables ORDER BY table_number ASC')
      .all();
    return json(results);
  }

  // POST /api/tables - 테이블 추가
  if (method === 'POST' && url.pathname === '/api/tables') {
    const body = await request.json() as { table_number: number };

    if (!body.table_number) {
      return json({ error: '테이블 번호가 필요합니다' }, 400);
    }

    // 중복 번호 확인
    const existing = await env.kiosk_db_001
      .prepare('SELECT id FROM tables WHERE table_number = ?')
      .bind(body.table_number)
      .first();

    if (existing) {
      return json({ error: `테이블 ${body.table_number}번은 이미 존재합니다` }, 409);
    }

    const qr_code_url = `https://kiosk-frontend-001.pages.dev/customer.html?table=${body.table_number}`;

    const result = await env.kiosk_db_001
      .prepare('INSERT INTO tables (table_number, qr_code_url, status) VALUES (?, ?, ?)')
      .bind(body.table_number, qr_code_url, 'available')
      .run();

    return json({ id: result.meta.last_row_id, table_number: body.table_number, qr_code_url }, 201);
  }

  // DELETE /api/tables/:id - 테이블 삭제
  const deleteMatch = url.pathname.match(/^\/api\/tables\/(\d+)$/);
  if (method === 'DELETE' && deleteMatch) {
    const id = Number(deleteMatch[1]);

    const existing = await env.kiosk_db_001
      .prepare('SELECT id FROM tables WHERE id = ?')
      .bind(id)
      .first();

    if (!existing) {
      return json({ error: '테이블을 찾을 수 없습니다' }, 404);
    }

    await env.kiosk_db_001
      .prepare('DELETE FROM tables WHERE id = ?')
      .bind(id)
      .run();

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
