import 'dotenv/config';
import express from 'express';
import OpenAI from 'openai';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const app = express();
const dataDir = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, 'ana-m3ak.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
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
`);

function configReady() {
  return Boolean(process.env.ADMIN_API_KEY && /^[a-f0-9]{64}$/i.test(process.env.TOKEN_ENCRYPTION_KEY || ''));
}
function requireAdmin(req, res, next) {
  const expected = process.env.ADMIN_API_KEY || '';
  const supplied = req.get('x-admin-key') || '';
  if (!expected || !supplied || supplied.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
}
function encryptSecret(value) {
  if (!value) return null;
  const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY || '', 'hex');
  if (key.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 64 hex characters');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':');
}
function decryptSecret(value) {
  if (!value) return null;
  const [ivHex, tagHex, dataHex] = value.split(':');
  const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY || '', 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
}

app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'ana-m3ak-api', database: 'sqlite', adminConfigured: Boolean(process.env.ADMIN_API_KEY) }));

// Private management API. Never expose ADMIN_API_KEY in public browser code.
app.get('/api/store', requireAdmin, (_req, res) => {
  const store = db.prepare('SELECT id,name,business_type,reply_language,agent_instructions,whatsapp_phone_number_id,created_at FROM stores ORDER BY id LIMIT 1').get();
  res.json({ store: store || null });
});
app.post('/api/store', requireAdmin, (req, res) => {
  const { name, business_type, reply_language, agent_instructions, whatsapp_phone_number_id, whatsapp_access_token } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'name_required' });
  const existing = db.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').get();
  const tokenEnc = whatsapp_access_token ? encryptSecret(String(whatsapp_access_token)) : null;
  if (existing) {
    db.prepare(`UPDATE stores SET name=?,business_type=?,reply_language=?,agent_instructions=?,whatsapp_phone_number_id=?,whatsapp_access_token_enc=COALESCE(?,whatsapp_access_token_enc) WHERE id=?`)
      .run(name.trim(), business_type || 'متجر عام', reply_language || 'الدارجة المغربية', agent_instructions || '', whatsapp_phone_number_id || null, tokenEnc, existing.id);
    return res.json({ ok: true, id: existing.id });
  }
  const info = db.prepare(`INSERT INTO stores(name,business_type,reply_language,agent_instructions,whatsapp_phone_number_id,whatsapp_access_token_enc) VALUES(?,?,?,?,?,?)`)
    .run(name.trim(), business_type || 'متجر عام', reply_language || 'الدارجة المغربية', agent_instructions || '', whatsapp_phone_number_id || null, tokenEnc);
  res.status(201).json({ ok: true, id: info.lastInsertRowid });
});
app.get('/api/products', requireAdmin, (_req, res) => {
  const store = db.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').get();
  res.json({ products: store ? db.prepare('SELECT * FROM products WHERE store_id=? ORDER BY id DESC').all(store.id) : [] });
});
app.post('/api/products', requireAdmin, (req, res) => {
  const store = db.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').get();
  if (!store) return res.status(400).json({ error: 'create_store_first' });
  const { name, description = '', price = 0, stock = 0 } = req.body || {};
  if (!name || !Number.isFinite(Number(price)) || Number(price) < 0 || !Number.isInteger(Number(stock)) || Number(stock) < 0) return res.status(400).json({ error: 'invalid_product' });
  const info = db.prepare('INSERT INTO products(store_id,name,description,price,stock) VALUES(?,?,?,?,?)').run(store.id, String(name).trim(), String(description), Number(price), Number(stock));
  res.status(201).json({ ok: true, id: info.lastInsertRowid });
});
app.get('/api/orders', requireAdmin, (_req, res) => {
  const store = db.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').get();
  res.json({ orders: store ? db.prepare('SELECT * FROM orders WHERE store_id=? ORDER BY id DESC LIMIT 200').all(store.id) : [] });
});
app.post('/api/orders', requireAdmin, (req, res) => {
  const store = db.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').get();
  if (!store) return res.status(400).json({ error: 'create_store_first' });
  const { customer_name, customer_phone, address, items = [], total = 0 } = req.body || {};
  if (!customer_name || !customer_phone || !address || !Array.isArray(items) || !Number.isFinite(Number(total)) || Number(total) < 0) return res.status(400).json({ error: 'invalid_order' });
  const info = db.prepare('INSERT INTO orders(store_id,customer_name,customer_phone,address,items_json,total) VALUES(?,?,?,?,?,?)').run(store.id, customer_name, customer_phone, address, JSON.stringify(items), Number(total));
  res.status(201).json({ ok: true, id: info.lastInsertRowid });
});

app.get('/webhook', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === process.env.WEBHOOK_VERIFY_TOKEN && process.env.WEBHOOK_VERIFY_TOKEN) return res.status(200).send(String(req.query['hub.challenge'] || ''));
  return res.sendStatus(403);
});
app.post('/webhook', (req, res) => {
  const secret = process.env.META_APP_SECRET;
  const signature = req.get('x-hub-signature-256') || '';
  if (!secret || !req.rawBody || !signature.startsWith('sha256=')) return res.sendStatus(401);
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex');
  const a = Buffer.from(signature); const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(401);
  res.sendStatus(200);
  processWebhook(req.body).catch(err => console.error('Webhook processing failed:', err.message));
});

async function processWebhook(body) {
  for (const entry of body.entry || []) for (const change of entry.changes || []) {
    if (change.field !== 'messages') continue;
    const value = change.value || {}; const phoneId = value.metadata?.phone_number_id;
    for (const msg of value.messages || []) {
      if (msg.type !== 'text' || !msg.text?.body || !phoneId || !msg.from || !msg.id) continue;
      await answerIncoming({ phoneId, from: msg.from, text: msg.text.body, messageId: msg.id });
    }
  }
}
async function answerIncoming({ phoneId, from, text, messageId }) {
  const store = db.prepare('SELECT * FROM stores WHERE whatsapp_phone_number_id=?').get(phoneId);
  if (!store || !store.whatsapp_access_token_enc) { console.warn('WhatsApp number not configured for store'); return; }
  try {
    db.prepare('INSERT INTO messages(store_id,customer_phone,whatsapp_message_id,direction,body) VALUES(?,?,?,?,?)').run(store.id, from, messageId, 'inbound', text);
  } catch (e) { if (String(e.code).includes('SQLITE_CONSTRAINT')) return; throw e; }
  if (!process.env.OPENAI_API_KEY || !process.env.OPENAI_MODEL) { console.warn('AI is not configured: set OPENAI_API_KEY and OPENAI_MODEL'); return; }
  const products = db.prepare('SELECT name,description,price,currency,stock FROM products WHERE store_id=? AND active=1 LIMIT 80').all(store.id);
  const catalog = products.map(p => `- ${p.name}: ${p.price} ${p.currency}; المتوفر: ${p.stock}; ${p.description}`).join('\n') || 'لا توجد منتجات مضافة بعد.';
  const ai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const result = await ai.responses.create({
    model: process.env.OPENAI_MODEL,
    instructions: `أنت مساعد مبيعات لمتجر ${store.name}. أجب بلغة ${store.reply_language}. كن واضحاً ومختصراً. لا تخترع الأسعار أو المخزون أو التوصيل. لا تؤكد طلباً أو أداءً؛ لا توجد معالجة طلبات عبر واتساب في هذه النسخة. إذا لم تعرف الجواب فقل إن صاحب المتجر سيؤكده. تعليمات المتجر: ${store.agent_instructions || 'لا توجد'}.\nالكتالوج:\n${catalog}`,
    input: text,
    max_output_tokens: 220
  });
  const reply = (result.output_text || 'سمح ليا، ما قدرتش نجاوبك دابا.').trim();
  const token = decryptSecret(store.whatsapp_access_token_enc);
  const version = process.env.WHATSAPP_GRAPH_VERSION;
  if (!version) throw new Error('WHATSAPP_GRAPH_VERSION is missing');
  const response = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: from, type: 'text', text: { preview_url: false, body: reply } })
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(`WhatsApp API ${response.status}: ${JSON.stringify(payload)}`);
  db.prepare('INSERT INTO messages(store_id,customer_phone,direction,body) VALUES(?,?,?,?)').run(store.id, from, 'outbound', reply);
}

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`Ana m3ak API listening on ${port}`);
  if (!configReady()) console.warn('Setup required: ADMIN_API_KEY and 64-character TOKEN_ENCRYPTION_KEY');
});
