CREATE TABLE IF NOT EXISTS stores (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 business_type TEXT DEFAULT 'متجر عام',
 reply_language TEXT DEFAULT 'الدارجة المغربية',
 agent_instructions TEXT DEFAULT '',
 whatsapp_phone_number_id TEXT UNIQUE,
 whatsapp_access_token_enc TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 description TEXT DEFAULT '',
 price REAL NOT NULL DEFAULT 0 CHECK(price >= 0),
 currency TEXT NOT NULL DEFAULT 'MAD',
 stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
 active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
 customer_name TEXT NOT NULL,
 customer_phone TEXT NOT NULL,
 address TEXT NOT NULL,
 items_json TEXT NOT NULL DEFAULT '[]',
 total REAL NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'new',
 source TEXT NOT NULL DEFAULT 'dashboard',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
 customer_phone TEXT NOT NULL,
 whatsapp_message_id TEXT UNIQUE,
 direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')),
 body TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS products_store_idx ON products(store_id);
CREATE INDEX IF NOT EXISTS orders_store_idx ON orders(store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS messages_store_customer_idx ON messages(store_id, customer_phone, created_at DESC);
