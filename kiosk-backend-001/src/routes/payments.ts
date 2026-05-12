import { Env } from '../types';

const TOSS_API_URL = 'https://api.tosspayments.com/v1/payments';

export async function handlePayments(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;

  // POST /api/payments/confirm - 결제 확인 (프론트에서 Toss 결제 후 호출)
  if (method === 'POST' && url.pathname === '/api/payments/confirm') {
    const body = await request.json() as {
      paymentKey: string;
      orderId: string;
      amount: number;
      order_id: number;
      payment_type: 'individual' | 'combined';
      group_id?: number;
    };

    if (!body.paymentKey || !body.orderId || !body.amount || !body.order_id) {
      return json({ error: '필수 항목 누락' }, 400);
    }

    // 중복 결제 방지 (combined일 때 KV 잠금)
    if (body.payment_type === 'combined' && body.group_id) {
      const lockKey = `payment_lock:group:${body.group_id}`;
      const existing = await env.kiosk_kv_001.get(lockKey);
      if (existing) return json({ error: '이미 결제가 진행 중입니다' }, 409);
      await env.kiosk_kv_001.put(lockKey, '1', { expirationTtl: 300 });
    }

    try {
      // Toss 결제 승인 요청
      const basicToken = btoa(`${env.TOSS_SECRET_KEY}:`);
      const tossRes = await fetch(`${TOSS_API_URL}/confirm`, {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${basicToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          paymentKey: body.paymentKey,
          orderId: body.orderId,
          amount: body.amount,
        }),
      });

      if (!tossRes.ok) {
        const err = await tossRes.json() as { message: string };
        return json({ error: err.message ?? 'Toss 결제 실패' }, 400);
      }

      // 개별 결제: 해당 주문만 paid
      if (body.payment_type === 'individual') {
        await env.kiosk_db_001
          .prepare('UPDATE orders SET status = ?, toss_payment_key = ?, payment_type = ? WHERE id = ?')
          .bind('paid', body.paymentKey, 'individual', body.order_id)
          .run();
      }

      // 통합 결제: 그룹 전체 주문 paid
      if (body.payment_type === 'combined' && body.group_id) {
        await env.kiosk_db_001
          .prepare('UPDATE orders SET status = ?, toss_payment_key = ?, payment_type = ? WHERE group_id = ? AND status = ?')
          .bind('paid', body.paymentKey, 'combined', body.group_id, 'unpaid')
          .run();

        // KV 잠금 해제
        const lockKey = `payment_lock:group:${body.group_id}`;
        await env.kiosk_kv_001.delete(lockKey);
      }

      return json({ ok: true });

    } catch (e) {
      // 오류 시 KV 잠금 해제
      if (body.payment_type === 'combined' && body.group_id) {
        const lockKey = `payment_lock:group:${body.group_id}`;
        await env.kiosk_kv_001.delete(lockKey);
      }
      return json({ error: '결제 처리 중 오류가 발생했습니다' }, 500);
    }
  }

  // POST /api/payments/webhook - Toss 웹훅 수신
  if (method === 'POST' && url.pathname === '/api/payments/webhook') {
    const body = await request.json() as {
      eventType: string;
      data: { paymentKey: string; status: string };
    };

    // 결제 취소 웹훅 처리
    if (body.eventType === 'PAYMENT_STATUS_CHANGED' && body.data.status === 'CANCELED') {
      await env.kiosk_db_001
        .prepare('UPDATE orders SET status = ? WHERE toss_payment_key = ?')
        .bind('cancelled', body.data.paymentKey)
        .run();
    }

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
