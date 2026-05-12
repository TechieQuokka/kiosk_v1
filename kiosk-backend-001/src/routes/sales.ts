import { Env } from '../types';

export async function handleSales(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;

  // GET /api/sales/summary?from=&to= - 기간별 매출 요약
  if (method === 'GET' && url.pathname === '/api/sales/summary') {
    const from = url.searchParams.get('from') ?? new Date(0).toISOString();
    const to = url.searchParams.get('to') ?? new Date().toISOString();

    const summary = await env.kiosk_db_001
      .prepare(`
        SELECT
          COUNT(*) as order_count,
          COALESCE(SUM(total_price), 0) as total_revenue
        FROM orders
        WHERE status != 'cancelled'
          AND created_at >= ?
          AND created_at <= ?
      `)
      .bind(from, to)
      .first<{ order_count: number; total_revenue: number }>();

    return json({ from, to, ...summary });
  }

  // GET /api/sales/by-table?from=&to= - 테이블별 매출
  if (method === 'GET' && url.pathname === '/api/sales/by-table') {
    const from = url.searchParams.get('from') ?? new Date(0).toISOString();
    const to = url.searchParams.get('to') ?? new Date().toISOString();

    const { results } = await env.kiosk_db_001
      .prepare(`
        SELECT
          o.table_id,
          t.table_number,
          COUNT(o.id) as order_count,
          COALESCE(SUM(o.total_price), 0) as total_revenue
        FROM orders o
        LEFT JOIN tables t ON o.table_id = t.id
        WHERE o.status != 'cancelled'
          AND o.created_at >= ?
          AND o.created_at <= ?
        GROUP BY o.table_id
        ORDER BY total_revenue DESC
      `)
      .bind(from, to)
      .all();

    return json(results);
  }

  // GET /api/sales/by-menu?from=&to= - 메뉴별 판매 순위
  if (method === 'GET' && url.pathname === '/api/sales/by-menu') {
    const from = url.searchParams.get('from') ?? new Date(0).toISOString();
    const to = url.searchParams.get('to') ?? new Date().toISOString();

    const { results } = await env.kiosk_db_001
      .prepare(`
        SELECT
          oi.menu_id,
          m.name as menu_name,
          SUM(oi.quantity) as total_quantity,
          SUM(oi.quantity * oi.unit_price) as total_revenue
        FROM order_items oi
        JOIN orders o ON oi.order_id = o.id
        JOIN menus m ON oi.menu_id = m.id
        WHERE o.status != 'cancelled'
          AND o.created_at >= ?
          AND o.created_at <= ?
        GROUP BY oi.menu_id
        ORDER BY total_quantity DESC
      `)
      .bind(from, to)
      .all();

    return json(results);
  }

  return json({ error: 'Not Found' }, 404);
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}
