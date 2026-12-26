const corsHeaders = { 'content-type': 'application/json; charset=utf-8' };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: corsHeaders });

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
function hexToBytes(hex) {
  if (!/^[a-f0-9]{64}$/i.test(hex || '')) throw new Error('TOKEN_ENCRYPTION_KEY must be 64 hex characters');
  return Uint8Array.from(hex.match(/.{2}/g), x => parseInt(x, 16));
}
function bytesToHex(bytes) { return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join(''); }
async function cryptoKey(env) { return crypto.subtle.importKey('raw', hexToBytes(env.TOKEN_ENCRYPTION_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']); }
async function encryptSecret(value, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(env), new TextEncoder().encode(value));
  return `${bytesToHex(iv)}:${bytesToHex(encrypted)}`;
}
async function decryptSecret(value, env) {
  const [ivHex, dataHex] = value.split(':');
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Uint8Array.from(ivHex.match(/.{2}/g), x => parseInt(x, 16)) }, await cryptoKey(env), Uint8Array.from(dataHex.match(/.{2}/g), x => parseInt(x, 16)));
  return new TextDecoder().decode(decrypted);
}
function authorized(request, env) {
  const supplied = request.headers.get('x-admin-key') || '';
  return Boolean(env.ADMIN_API_KEY && supplied && safeEqual(supplied, env.ADMIN_API_KEY));
}
async function verifyMetaSignature(raw, signature, secret) {
  if (!signature?.startsWith('sha256=') || !secret) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = bytesToHex(await crypto.subtle.sign('HMAC', key, raw));
  return safeEqual(signature, `sha256=${digest}`);
}
async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') return json({ ok: true, service: 'ana-m3ak-api', database: 'cloudflare-d1' });

    if (url.pathname === '/webhook' && request.method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge') || '';
      if (mode === 'subscribe' && env.WEBHOOK_VERIFY_TOKEN && safeEqual(token || '', env.WEBHOOK_VERIFY_TOKEN)) return new Response(challenge, { status: 200 });
      return new Response('Forbidden', { status: 403 });
    }
    if (url.pathname === '/webhook' && request.method === 'POST') {
      const raw = await request.arrayBuffer();
      const valid = await verifyMetaSignature(raw, request.headers.get('x-hub-signature-256'), env.META_APP_SECRET);
      if (!valid) return new Response('Unauthorized', { status: 401 });
      let body;
      try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response('Bad JSON', { status: 400 }); }
      ctx.waitUntil(processWebhook(body, env));
      return new Response('EVENT_RECEIVED', { status: 200 });
    }

    if (url.pathname.startsWith('/api/')) {
      if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401);
      if (url.pathname === '/api/store' && request.method === 'GET') {
        const store = await env.DB.prepare('SELECT id,name,business_type,reply_language,agent_instructions,whatsapp_phone_number_id,created_at FROM stores ORDER BY id LIMIT 1').first();
        return json({ store: store || null });
      }
      if (url.pathname === '/api/store' && request.method === 'POST') {
        const body = await readJson(request);
        if (!body?.name || typeof body.name !== 'string' || !body.name.trim()) return json({ error: 'name_required' }, 400);
        const existing = await env.DB.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').first();
        const tokenEnc = body.whatsapp_access_token ? await encryptSecret(String(body.whatsapp_access_token), env) : null;
        const fields = [body.name.trim(), body.business_type || 'متجر عام', body.reply_language || 'الدارجة المغربية', body.agent_instructions || '', body.whatsapp_phone_number_id || null, tokenEnc];
        if (existing) {
          await env.DB.prepare('UPDATE stores SET name=?,business_type=?,reply_language=?,agent_instructions=?,whatsapp_phone_number_id=?,whatsapp_access_token_enc=COALESCE(?,whatsapp_access_token_enc) WHERE id=?').bind(...fields, existing.id).run();
          return json({ ok: true, id: existing.id });
        }
        const result = await env.DB.prepare('INSERT INTO stores(name,business_type,reply_language,agent_instructions,whatsapp_phone_number_id,whatsapp_access_token_enc) VALUES(?,?,?,?,?,?)').bind(...fields).run();
        return json({ ok: true, id: result.meta.last_row_id }, 201);
      }
      if (url.pathname === '/api/products' && request.method === 'GET') {
        const store = await env.DB.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').first();
        const result = store ? await env.DB.prepare('SELECT * FROM products WHERE store_id=? ORDER BY id DESC').bind(store.id).all() : { results: [] };
        return json({ products: result.results || [] });
      }
      if (url.pathname === '/api/products' && request.method === 'POST') {
        const store = await env.DB.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').first();
        if (!store) return json({ error: 'create_store_first' }, 400);
        const body = await readJson(request);
        if (!body?.name || !Number.isFinite(Number(body.price ?? 0)) || Number(body.price ?? 0) < 0 || !Number.isInteger(Number(body.stock ?? 0)) || Number(body.stock ?? 0) < 0) return json({ error: 'invalid_product' }, 400);
        const result = await env.DB.prepare('INSERT INTO products(store_id,name,description,price,stock) VALUES(?,?,?,?,?)').bind(store.id, String(body.name).trim(), String(body.description || ''), Number(body.price || 0), Number(body.stock || 0)).run();
        return json({ ok: true, id: result.meta.last_row_id }, 201);
      }
      if (url.pathname === '/api/orders' && request.method === 'GET') {
        const store = await env.DB.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').first();
        const result = store ? await env.DB.prepare('SELECT * FROM orders WHERE store_id=? ORDER BY id DESC LIMIT 200').bind(store.id).all() : { results: [] };
        return json({ orders: result.results || [] });
      }
      if (url.pathname === '/api/orders' && request.method === 'POST') {
        const store = await env.DB.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').first();
        if (!store) return json({ error: 'create_store_first' }, 400);
        const body = await readJson(request);
        if (!body?.customer_name || !body.customer_phone || !body.address || !Array.isArray(body.items || []) || !Number.isFinite(Number(body.total || 0)) || Number(body.total || 0) < 0) return json({ error: 'invalid_order' }, 400);
        const result = await env.DB.prepare('INSERT INTO orders(store_id,customer_name,customer_phone,address,items_json,total) VALUES(?,?,?,?,?,?)').bind(store.id, body.customer_name, body.customer_phone, body.address, JSON.stringify(body.items || []), Number(body.total || 0)).run();
        return json({ ok: true, id: result.meta.last_row_id }, 201);
      }
      return json({ error: 'not_found' }, 404);
    }
    return json({ error: 'not_found' }, 404);
  }
};

async function processWebhook(body, env) {
  for (const entry of body.entry || []) for (const change of entry.changes || []) {
    if (change.field !== 'messages') continue;
    const value = change.value || {};
    const phoneId = value.metadata?.phone_number_id;
    for (const msg of value.messages || []) {
      if (msg.type !== 'text' || !msg.text?.body || !phoneId || !msg.from || !msg.id) continue;
      await answerIncoming({ phoneId, from: msg.from, text: msg.text.body, messageId: msg.id }, env);
    }
  }
}
async function answerIncoming({ phoneId, from, text, messageId }, env) {
  const store = await env.DB.prepare('SELECT * FROM stores WHERE whatsapp_phone_number_id=?').bind(phoneId).first();
  if (!store?.whatsapp_access_token_enc) return;
  try {
    await env.DB.prepare('INSERT INTO messages(store_id,customer_phone,whatsapp_message_id,direction,body) VALUES(?,?,?,?,?)').bind(store.id, from, messageId, 'inbound', text).run();
  } catch { return; }
  if (!env.OPENAI_API_KEY || !env.OPENAI_MODEL) return;
  const { results: products = [] } = await env.DB.prepare('SELECT name,description,price,currency,stock FROM products WHERE store_id=? AND active=1 LIMIT 80').bind(store.id).all();
  const catalog = products.map(p => `- ${p.name}: ${p.price} ${p.currency}; المتوفر: ${p.stock}; ${p.description}`).join('\n') || 'لا توجد منتجات مضافة بعد.';
  const aiResponse = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: env.OPENAI_MODEL, instructions: `أنت مساعد مبيعات لمتجر ${store.name}. أجب بلغة ${store.reply_language}. كن واضحاً ومختصراً. لا تخترع الأسعار أو المخزون أو التوصيل. لا تؤكد طلباً أو أداءً؛ لا توجد معالجة طلبات عبر واتساب في هذه النسخة. إذا لم تعرف الجواب فقل إن صاحب المتجر سيؤكده. تعليمات المتجر: ${store.agent_instructions || 'لا توجد'}.\nالكتالوج:\n${catalog}`, input: text, max_output_tokens: 220 })
  });
  if (!aiResponse.ok) throw new Error(`OpenAI API ${aiResponse.status}`);
  const ai = await aiResponse.json();
  const reply = (ai.output || []).flatMap(item => item.content || []).filter(item => item.type === 'output_text').map(item => item.text).join('\n').trim() || 'سمح ليا، ما قدرتش نجاوبك دابا.';
  const token = await decryptSecret(store.whatsapp_access_token_enc, env);
  if (!env.WHATSAPP_GRAPH_VERSION) throw new Error('WHATSAPP_GRAPH_VERSION is missing');
  const sent = await fetch(`https://graph.facebook.com/${env.WHATSAPP_GRAPH_VERSION}/${phoneId}/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: from, type: 'text', text: { preview_url: false, body: reply } })
  });
  if (!sent.ok) throw new Error(`WhatsApp API ${sent.status}`);
  await env.DB.prepare('INSERT INTO messages(store_id,customer_phone,direction,body) VALUES(?,?,?,?)').bind(store.id, from, 'outbound', reply).run();
}
