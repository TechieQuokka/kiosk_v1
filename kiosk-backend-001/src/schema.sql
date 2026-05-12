-- tables
CREATE TABLE IF NOT EXISTS tables (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  table_number INTEGER NOT NULL,
  qr_code_url  TEXT NOT NULL,
  status       TEXT DEFAULT 'available'
);

-- menus (이미지 없음)
CREATE TABLE IF NOT EXISTS menus (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  price         INTEGER NOT NULL,
  is_available  INTEGER DEFAULT 1,
  display_order INTEGER DEFAULT 0
);

-- sessions
CREATE TABLE IF NOT EXISTS sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  table_id   INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- groups
CREATE TABLE IF NOT EXISTS groups (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id     INTEGER NOT NULL,
  created_at     TEXT NOT NULL,
  window_closed_at TEXT NOT NULL
);

-- user_tokens
CREATE TABLE IF NOT EXISTS user_tokens (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  INTEGER NOT NULL,
  group_id    INTEGER NOT NULL,
  joined_at   TEXT NOT NULL,
  color_hsl   TEXT NOT NULL,
  device_type TEXT NOT NULL
);

-- orders
CREATE TABLE IF NOT EXISTS orders (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id         INTEGER,
  user_token_id    INTEGER,
  table_id         INTEGER NOT NULL,
  status           TEXT DEFAULT 'unpaid',
  total_price      INTEGER NOT NULL,
  toss_payment_key TEXT,
  payment_type     TEXT,
  created_at       TEXT NOT NULL
);

-- order_items
CREATE TABLE IF NOT EXISTS order_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL,
  menu_id    INTEGER NOT NULL,
  quantity   INTEGER NOT NULL,
  unit_price INTEGER NOT NULL
);
