import { Env } from '../types';

// HSL 황금각 색상 배정
function getHslColor(order: number): string {
  const h = (order * 137.5) % 360;
  return `hsl(${h.toFixed(1)}, 70%, 55%)`;
}

// 기기 타입 감지
function getDeviceType(userAgent: string): string {
  if (/tablet|ipad/i.test(userAgent)) return 'tablet';
  if (/mobile|android|iphone/i.test(userAgent)) return 'mobile';
  return 'pc';
}

export async function handleSessions(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  // POST /api/sessions/scan - QR 스캔 진입점
  if (request.method === 'POST' && url.pathname === '/api/sessions/scan') {
    const body = await request.json() as { table_id: number };
    if (!body.table_id) return json({ error: 'table_id 필수' }, 400);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const windowClosedAt = new Date(now.getTime() + 60 * 1000);
    const ua = request.headers.get('User-Agent') ?? '';
    const deviceType = getDeviceType(ua);

    // 1. 활성 세션 확인
    let session = await env.kiosk_db_001
      .prepare('SELECT * FROM sessions WHERE table_id = ? AND expires_at > ? LIMIT 1')
      .bind(body.table_id, now.toISOString())
      .first<{ id: number; table_id: number; created_at: string; expires_at: string }>();

    if (!session) {
      const result = await env.kiosk_db_001
        .prepare('INSERT INTO sessions (table_id, created_at, expires_at) VALUES (?, ?, ?)')
        .bind(body.table_id, now.toISOString(), expiresAt.toISOString())
        .run();
      session = { id: result.meta.last_row_id as number, table_id: body.table_id, created_at: now.toISOString(), expires_at: expiresAt.toISOString() };
    }

    // 2. 활성 그룹 확인
    let group = await env.kiosk_db_001
      .prepare('SELECT * FROM groups WHERE session_id = ? AND window_closed_at > ? LIMIT 1')
      .bind(session.id, now.toISOString())
      .first<{ id: number; session_id: number; created_at: string; window_closed_at: string }>();

    if (!group) {
      const result = await env.kiosk_db_001
        .prepare('INSERT INTO groups (session_id, created_at, window_closed_at) VALUES (?, ?, ?)')
        .bind(session.id, now.toISOString(), windowClosedAt.toISOString())
        .run();
      group = { id: result.meta.last_row_id as number, session_id: session.id, created_at: now.toISOString(), window_closed_at: windowClosedAt.toISOString() };
    }

    // 3. 그룹 내 현재 인원 수 확인 → 색상 배정
    const countResult = await env.kiosk_db_001
      .prepare('SELECT COUNT(*) as cnt FROM user_tokens WHERE group_id = ?')
      .bind(group.id)
      .first<{ cnt: number }>();
    const order = (countResult?.cnt ?? 0) + 1;
    const colorHsl = getHslColor(order);

    // 4. user_token 발급
    const tokenResult = await env.kiosk_db_001
      .prepare('INSERT INTO user_tokens (session_id, group_id, joined_at, color_hsl, device_type) VALUES (?, ?, ?, ?, ?)')
      .bind(session.id, group.id, now.toISOString(), colorHsl, deviceType)
      .run();
    const userTokenId = tokenResult.meta.last_row_id as number;

    return json({
      user_token_id: userTokenId,
      session_id: session.id,
      group_id: group.id,
      color_hsl: colorHsl,
      device_type: deviceType,
      window_closed_at: group.window_closed_at,
    }, 201);
  }

  // GET /api/sessions/:sessionId/group-members - 그룹 멤버 조회
  const membersMatch = url.pathname.match(/^\/api\/sessions\/(\d+)\/group-members$/);
  if (request.method === 'GET' && membersMatch) {
    const sessionId = Number(membersMatch[1]);
    const now = new Date().toISOString();

    const group = await env.kiosk_db_001
      .prepare('SELECT * FROM groups WHERE session_id = ? AND window_closed_at > ? LIMIT 1')
      .bind(sessionId, now)
      .first<{ id: number }>();

    if (!group) return json({ members: [] });

    const { results } = await env.kiosk_db_001
      .prepare('SELECT id, color_hsl, device_type, joined_at FROM user_tokens WHERE group_id = ?')
      .bind(group.id)
      .all();

    return json({ members: results });
  }

  return json({ error: 'Not Found' }, 404);
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}
