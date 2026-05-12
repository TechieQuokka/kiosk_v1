import { Env } from '../types';

export async function handleOrders(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;

  // POST /api/orders - 주문 생성
  if (method === 'POST' && url.pathname === '/api/orders') {
    const body = await request.json() as {
      user_token_id: number;
      group_id: number;
      table_id: number;
      items: { menu_id: number; quantity: number }[];
    };

    if (!body.user_token_id || !body.group_id || !body.table_id || !body.items?.length) {
      return json({ error: '필수 항목 누락' }, 400);
    }

    // 메뉴 유효성 검사 + 품절 확인 + 총액 계산
    let total_price = 0;
    const itemsWithPrice: { menu_id: number; quantity: number; unit_price: number }[] = [];

    for (const item of body.items) {
      const menu = await env.kiosk_db_001
        .prepare('SELECT * FROM menus WHERE id = ?')
        .bind(item.menu_id)
        .first<{ id: number; price: number; is_available: number; name: string }>();

      if (!menu) return json({ error: `메뉴 ${item.menu_id}가 존재하지 않습니다` }, 400);
      if (!menu.is_available) return json({ error: `${menu.name}은 현재 품절입니다` }, 400);

      total_price += menu.price * item.quantity;
      itemsWithPrice.push({ menu_id: item.menu_id, quantity: item.quantity, unit_price: menu.price });
    }

    const now = new Date().toISOString();

    // 주문 생성
    const orderResult = await env.kiosk_db_001
      .prepare('INSERT INTO orders (group_id, user_token_id, table_id, total_price, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(body.group_id, body.user_token_id, body.table_id, total_price, now)
      .run();
    const orderId = orderResult.meta.last_row_id as number;

    // 주문 상세 생성
    for (const item of itemsWithPrice) {
      await env.kiosk_db_001
        .prepare('INSERT INTO order_items (order_id, menu_id, quantity, unit_price) VALUES (?, ?, ?, ?)')
        .bind(orderId, item.menu_id, item.quantity, item.unit_price)
        .run();
    }

    return json({ order_id: orderId, total_price }, 201);
  }

  // GET /api/orders/group/:groupId - 그룹 전체 주문 조회
  const groupMatch = url.pathname.match(/^\/api\/orders\/group\/(\d+)$/);
  if (method === 'GET' && groupMatch) {
    const groupId = Number(groupMatch[1]);

    const { results: orders } = await env.kiosk_db_001
      .prepare('SELECT * FROM orders WHERE group_id = ? ORDER BY created_at ASC')
      .bind(groupId)
      .all();

    const ordersWithItems = await Promise.all(orders.map(async (order: any) => {
      const { results: items } = await env.kiosk_db_001
        .prepare(`
          SELECT oi.*, m.name as menu_name
          FROM order_items oi
          JOIN menus m ON oi.menu_id = m.id
          WHERE oi.order_id = ?
        `)
        .bind(order.id)
        .all();
      return { ...order, items };
    }));

    return json(ordersWithItems);
  }

  // GET /api/orders/table/:tableId - 테이블 전체 주문 조회 (서빙화면용)
  const tableMatch = url.pathname.match(/^\/api\/orders\/table\/(\d+)$/);
  if (method === 'GET' && tableMatch) {
    const tableId = Number(tableMatch[1]);

    const { results: orders } = await env.kiosk_db_001
      .prepare(`
        SELECT o.*, ut.color_hsl
        FROM orders o
        LEFT JOIN user_tokens ut ON o.user_token_id = ut.id
        WHERE o.table_id = ? AND o.status != 'done' AND o.status != 'cancelled'
        ORDER BY o.created_at ASC
      `)
      .bind(tableId)
      .all();

    const ordersWithItems = await Promise.all(orders.map(async (order: any) => {
      const { results: items } = await env.kiosk_db_001
        .prepare(`
          SELECT oi.*, m.name as menu_name
          FROM order_items oi
          JOIN menus m ON oi.menu_id = m.id
          WHERE oi.order_id = ?
        `)
        .bind(order.id)
        .all();
      return { ...order, items };
    }));

    return json(ordersWithItems);
  }

  // PATCH /api/orders/:id/status - 주문 상태 변경
  const statusMatch = url.pathname.match(/^\/api\/orders\/(\d+)\/status$/);
  if (method === 'PATCH' && statusMatch) {
    const orderId = Number(statusMatch[1]);
    const body = await request.json() as { status: string };
    const validStatuses = ['unpaid', 'paid', 'preparing', 'served', 'done', 'cancelled'];

    if (!validStatuses.includes(body.status)) {
      return json({ error: '유효하지 않은 상태값' }, 400);
    }

    await env.kiosk_db_001
      .prepare('UPDATE orders SET status = ? WHERE id = ?')
      .bind(body.status, orderId)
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
