import { Env } from './types';

export async function handleCron(env: Env): Promise<void> {
  const now = new Date().toISOString();
  console.log(`[Cron] 세션 정리 시작: ${now}`);

  try {
    // 1. 만료된 세션 ID 목록 조회
    const { results: expiredSessions } = await env.kiosk_db_001
      .prepare('SELECT id FROM sessions WHERE expires_at < ?')
      .bind(now)
      .all<{ id: number }>();

    if (expiredSessions.length === 0) {
      console.log('[Cron] 정리할 세션 없음');
      return;
    }

    const expiredIds = expiredSessions.map(s => s.id);
    console.log(`[Cron] 만료 세션 ${expiredIds.length}개 발견`);

    for (const sessionId of expiredIds) {
      // 2. user_tokens 삭제
      await env.kiosk_db_001
        .prepare('DELETE FROM user_tokens WHERE session_id = ?')
        .bind(sessionId)
        .run();

      // 3. groups 삭제
      await env.kiosk_db_001
        .prepare('DELETE FROM groups WHERE session_id = ?')
        .bind(sessionId)
        .run();

      // 4. KV 캐시 정리
      await env.kiosk_kv_001.delete(`session:${sessionId}`);
    }

    // 5. sessions 삭제
    await env.kiosk_db_001
      .prepare('DELETE FROM sessions WHERE expires_at < ?')
      .bind(now)
      .run();

    console.log(`[Cron] 세션 정리 완료: ${expiredIds.length}개 삭제`);
  } catch (e) {
    console.error('[Cron] 세션 정리 오류:', e);
  }
}
