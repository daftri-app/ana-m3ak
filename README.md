# Ana m3ak — Local database backend (phase 3)

This version removes the Supabase dependency and stores data in SQLite on the server. It creates its tables automatically on first start.

## What is included
- SQLite database for stores, products, orders and messages.
- Private management API protected by `x-admin-key`.
- Encrypted storage for the store's WhatsApp access token (AES-256-GCM).
- Meta webhook signature validation (`X-Hub-Signature-256`) and verification handshake.
- WhatsApp Cloud API sender uses the phone number ID and token belonging to the matched store.
- AI replies only when `OPENAI_API_KEY` and a valid `OPENAI_MODEL` are configured.

## Important
- This is a safer development foundation, not a production-ready SaaS dashboard. The existing `index.html` has not yet been connected to these API endpoints.
- Set a persistent disk for `DATA_DIR` on any host. Without persistent storage, SQLite data may be lost on redeploy/restart.
- Use HTTPS. Keep `.env` private and never commit real secrets to GitHub or put them in `index.html`.
- The first version manages one store through the private API. Multi-user accounts, team roles, customer handoff, payment/delivery integrations, media messages, rate limiting and production monitoring still need implementation.
- Do not configure a guessed Meta Graph API version or OpenAI model. Use values supported by your Meta app and OpenAI account.

## Run locally
1. Install Node.js 20 or newer.
2. Copy `.env.example` to `.env` and fill the required secrets.
3. Run `npm install` then `npm start`.
4. Check `http://localhost:3000/health`.

Generate secrets locally (do not send them in chat):
- Admin key: a long random string.
- Encryption key: 32 random bytes represented as 64 hexadecimal characters.

## Private API examples
Send `x-admin-key: YOUR_ADMIN_API_KEY` with each request.
- `GET /api/store`
- `POST /api/store` with `{ "name":"My shop", "whatsapp_phone_number_id":"...", "whatsapp_access_token":"..." }`
- `GET /api/products`
- `POST /api/products` with `{ "name":"Item", "price":100, "stock":5 }`
- `GET /api/orders`
- `POST /api/orders` with `{ "customer_name":"Name", "customer_phone":"06...", "address":"City", "items":[], "total":100 }`

## Webhook
- Callback: `https://YOUR_DOMAIN/webhook`
- Verification token: `WEBHOOK_VERIFY_TOKEN`
- Subscribe to WhatsApp `messages` events.
- Set `META_APP_SECRET`, `WHATSAPP_GRAPH_VERSION`, `OPENAI_API_KEY`, `OPENAI_MODEL`.
