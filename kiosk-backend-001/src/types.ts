export interface Env {
  kiosk_db_001: D1Database;
  kiosk_kv_001: KVNamespace;
  TOSS_CLIENT_KEY: string;
  TOSS_SECRET_KEY: string;
  ADMIN_ID: string;
  ADMIN_PASSWORD: string;
  JWT_SECRET: string;
}

export interface Menu {
  id: number;
  name: string;
  price: number;
  is_available: number;
  display_order: number;
}
