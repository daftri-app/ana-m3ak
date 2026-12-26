# Ana m3ak — Cloudflare Workers + D1 (free-tier starter)

This backend is adapted for Cloudflare Workers and D1. It avoids a paid Render instance and avoids SQLite on an ephemeral filesystem.

## Included
- Worker endpoints: `/health`, `/webhook`, `/api/store`, `/api/products`, `/api/orders`.
- D1 schema for stores, products, orders and messages.
- Meta webhook verification and `X-Hub-Signature-256` validation.
- AES-GCM encryption for the stored WhatsApp access token.
- OpenAI Responses API call and WhatsApp Cloud API reply.

## Important limitations
- Starter foundation only; not a production-ready multi-tenant SaaS.
- Existing `index.html` is not connected to these API routes yet.
- Admin API is a single shared key; do not put it in public frontend code.
- Orders created through the dashboard API are not yet created from WhatsApp conversations.
- OpenAI API and WhatsApp usage can incur separate charges. Cloudflare free-tier quotas apply and can change.
- Keep all API keys and secrets in Cloudflare Worker Secrets, never in GitHub or `index.html`.

## Cloudflare setup overview
1. Create a D1 database named `ana-m3ak-db` in Cloudflare Dashboard.
2. Open the D1 database console and execute all SQL from `schema.sql`.
3. In the Worker settings, add a D1 binding named `DB` pointing to `ana-m3ak-db`.
4. Deploy `worker.js` as a Worker named `ana-m3ak-api`.
5. Add these Worker secrets/variables: `ADMIN_API_KEY`, `TOKEN_ENCRYPTION_KEY` (64 hex characters), `META_APP_SECRET`, `WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_GRAPH_VERSION`, `OPENAI_API_KEY`, `OPENAI_MODEL`.
6. Test `https://YOUR-WORKER.workers.dev/health`; expect `{"ok":true,...}`.
7. Only after health works, configure the Meta webhook URL as `https://YOUR-WORKER.workers.dev/webhook`.

## API security
Send `x-admin-key: YOUR_ADMIN_API_KEY` for `/api/*` calls. Generate a long random admin key and a random 32-byte encryption key. Never share secrets in chat.
