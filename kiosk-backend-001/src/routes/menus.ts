import { Env } from '../types';

export async function handleMenus(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;

  // GET /api/menus - 전체 메뉴 조회
  if (method === 'GET') {
    const { results } = await env.kiosk_db_001
      .prepare('SELECT * FROM menus ORDER BY display_order ASC')
      .all();
    return json(results);
  }

  // POST /api/menus - 메뉴 추가
  if (method === 'POST') {
    const body = await request.json() as { name: string; price: number; display_order?: number };
    if (!body.name || !body.price) {
      return json({ error: '이름과 가격은 필수입니다' }, 400);
    }
    const result = await env.kiosk_db_001
      .prepare('INSERT INTO menus (name, price, display_order) VALUES (?, ?, ?)')
      .bind(body.name, body.price, body.display_order ?? 0)
      .run();
    return json({ id: result.meta.last_row_id }, 201);
  }

  // PATCH /api/menus/:id - 메뉴 수정
  const patchMatch = url.pathname.match(/^\/api\/menus\/(\d+)$/);
  if (method === 'PATCH' && patchMatch) {
    const id = patchMatch[1];
    const body = await request.json() as Partial<{ name: string; price: number; is_available: number; display_order: number }>;

    const fields: string[] = [];
    const values: (string | number)[] = [];

    if (body.name !== undefined)          { fields.push('name = ?');          values.push(body.name); }
    if (body.price !== undefined)         { fields.push('price = ?');         values.push(body.price); }
    if (body.is_available !== undefined)  { fields.push('is_available = ?');  values.push(body.is_available); }
    if (body.display_order !== undefined) { fields.push('display_order = ?'); values.push(body.display_order); }

    if (fields.length === 0) return json({ error: '수정할 항목이 없습니다' }, 400);

    values.push(Number(id));
    await env.kiosk_db_001
      .prepare(`UPDATE menus SET ${fields.join(', ')} WHERE id = ?`)
      .bind(...values)
      .run();
    return json({ ok: true });
  }

  // DELETE /api/menus/:id - 메뉴 삭제
  const deleteMatch = url.pathname.match(/^\/api\/menus\/(\d+)$/);
  if (method === 'DELETE' && deleteMatch) {
    const id = deleteMatch[1];
    await env.kiosk_db_001
      .prepare('DELETE FROM menus WHERE id = ?')
      .bind(Number(id))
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
