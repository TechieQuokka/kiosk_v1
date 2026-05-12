import { Env } from './types';
import { handleMenus } from './routes/menus';
import { handleSessions } from './routes/sessions';
import { handleOrders } from './routes/orders';
import { handlePayments } from './routes/payments';
import { handleSSE } from './routes/sse';
import { handleSales } from './routes/sales';
import { handleAuth, requireAdmin } from './routes/auth';
import { handleTables } from './routes/tables';
import { handleCron } from './cron';
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    // CORS
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        },
      });
    }
    // 인증 API
    if (path.startsWith('/api/auth')) {
      return handleAuth(request, env);
    }
    // 메뉴 API
    if (path.startsWith('/api/menus')) {
      if (request.method !== 'GET') {
        const authError = await requireAdmin(request, env);
        if (authError) return authError;
      }
      return handleMenus(request, env);
    }
    // 테이블 API
    if (path.startsWith('/api/tables')) {
      if (request.method !== 'GET') {
        const authError = await requireAdmin(request, env);
        if (authError) return authError;
      }
      return handleTables(request, env);
    }
    // 세션 API
    if (path.startsWith('/api/sessions')) {
      return handleSessions(request, env);
    }
    // 주문 API
    if (path.startsWith('/api/orders')) {
      return handleOrders(request, env);
    }
    // 결제 API
    if (path.startsWith('/api/payments')) {
      return handlePayments(request, env);
    }
    // SSE API
    if (path.startsWith('/api/sse')) {
      return handleSSE(request, env);
    }
    // 매출 API (관리자만)
    if (path.startsWith('/api/sales')) {
      const authError = await requireAdmin(request, env);
      if (authError) return authError;
      return handleSales(request, env);
    }
    return json({ error: 'Not Found' }, 404);
  },
  async scheduled(event: ScheduledEvent, env: Env): Promise<void> {
    await handleCron(env);
  },
} satisfies ExportedHandler<Env>;
