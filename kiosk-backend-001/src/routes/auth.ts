import { Env } from '../types';

// Base64URL 인코딩
function base64url(str: string): string {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

// 간단한 JWT 생성 (HS256)
async function createJWT(payload: object, secret: string): Promise<string> {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify(payload));
  const data = `${header}.${body}`;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  const sig = base64url(String.fromCharCode(...new Uint8Array(signature)));

  return `${data}.${sig}`;
}

// JWT 검증
async function verifyJWT(token: string, secret: string): Promise<object | null> {
  try {
    const [header, body, sig] = token.split('.');
    const data = `${header}.${body}`;

    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const sigBytes = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(data));
    if (!valid) return null;

    return JSON.parse(atob(body));
  } catch {
    return null;
  }
}

// bcrypt 없이 PBKDF2로 비밀번호 검증
async function verifyPassword(password: string, hash: string): Promise<boolean> {
  // hash 형식: "pbkdf2:salt:digest"
  const [, salt, storedDigest] = hash.split(':');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  const digest = btoa(String.fromCharCode(...new Uint8Array(bits)));
  return digest === storedDigest;
}

export async function handleAuth(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;

  // POST /api/auth/login - 로그인
  if (method === 'POST' && url.pathname === '/api/auth/login') {
    const body = await request.json() as { id: string; password: string };

    if (!body.id || !body.password) {
      return json({ error: '아이디와 비밀번호를 입력하세요' }, 400);
    }

    // 환경변수와 비교
    if (body.id !== env.ADMIN_ID) {
      return json({ error: '아이디 또는 비밀번호가 올바르지 않습니다' }, 401);
    }

    const passwordValid = await verifyPassword(body.password, env.ADMIN_PASSWORD);
    if (!passwordValid) {
      return json({ error: '아이디 또는 비밀번호가 올바르지 않습니다' }, 401);
    }

    // JWT 발급 (24시간)
    const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24;
    const token = await createJWT({ id: body.id, exp }, env.JWT_SECRET);

    // KV에 세션 저장
    await env.kiosk_kv_001.put(`admin_session:${token}`, body.id, { expirationTtl: 60 * 60 * 24 });

    return json({ token });
  }

  // POST /api/auth/logout - 로그아웃
  if (method === 'POST' && url.pathname === '/api/auth/logout') {
    const token = request.headers.get('Authorization')?.replace('Bearer ', '');
    if (token) {
      await env.kiosk_kv_001.delete(`admin_session:${token}`);
    }
    return json({ ok: true });
  }

  // GET /api/auth/verify - 토큰 검증
  if (method === 'GET' && url.pathname === '/api/auth/verify') {
    const token = request.headers.get('Authorization')?.replace('Bearer ', '');
    if (!token) return json({ valid: false }, 401);

    const session = await env.kiosk_kv_001.get(`admin_session:${token}`);
    if (!session) return json({ valid: false }, 401);

    const payload = await verifyJWT(token, env.JWT_SECRET);
    if (!payload) return json({ valid: false }, 401);

    return json({ valid: true });
  }

  return json({ error: 'Not Found' }, 404);
}

// 미들웨어: 관리자 인증 확인
export async function requireAdmin(request: Request, env: Env): Promise<Response | null> {
  const token = request.headers.get('Authorization')?.replace('Bearer ', '');
  if (!token) return json({ error: '인증이 필요합니다' }, 401);

  const session = await env.kiosk_kv_001.get(`admin_session:${token}`);
  if (!session) return json({ error: '세션이 만료되었습니다' }, 401);

  return null;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}

export { verifyJWT };
