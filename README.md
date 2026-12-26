# Ana m3ak — Backend starter (Phase 2)

This is a **backend starter**, not a live WhatsApp integration yet.

## Included
- Express API with `/health`
- Meta WhatsApp webhook verification (`GET /webhook`)
- Incoming text webhook handling (`POST /webhook`)
- Store lookup by Meta `phone_number_id` (multi-store foundation)
- Product catalog lookup scoped to that store
- AI reply via OpenAI Responses API
- Outbound WhatsApp text message via Meta Cloud API
- Supabase schema for stores, products, and messages
- Duplicate inbound webhook protection using WhatsApp message ID

## Important limitations
- No dashboard login/authentication yet.
- No order creation, payment, delivery integration, human handoff workflow, media handling, or conversation memory yet.
- The sample sender uses one `WHATSAPP_PHONE_NUMBER_ID` from environment. A production multi-store sender must use the phone number ID mapped to the store and the correct token for that connected business.
- Configure Meta's current Graph API version in `WHATSAPP_GRAPH_VERSION` (for example `vXX.X` is a placeholder; do not deploy it as-is).
- This server does not validate `X-Hub-Signature-256` yet. Add signature validation before production.
- Never put API keys or the Supabase service-role key in the browser, GitHub, or public files.

## Setup (computer or hosted Node.js service)
1. Create a Supabase project and run `database/schema.sql` in its SQL editor.
2. Copy `.env.example` to `.env` and fill in private values.
3. Set `WHATSAPP_GRAPH_VERSION` to a currently supported Meta Graph API version.
4. Install and start:
   ```bash
   npm install
   npm start
   ```
5. Deploy this Node.js service to a host that supports persistent server processes and HTTPS.
6. In Meta Developer dashboard, configure the webhook callback URL as:
   `https://YOUR-DOMAIN/webhook`
   and use the exact `WEBHOOK_VERIFY_TOKEN` value.
7. Subscribe the WhatsApp webhook to the `messages` field.
8. Add the store row and its products in Supabase. Set `whatsapp_phone_number_id` to the receiving number's Meta phone number ID.

## Test
Open `https://YOUR-DOMAIN/health`. It should return:
```json
{"ok":true,"service":"ana-m3ak-api"}
```

## References
- OpenAI Responses API: https://developers.openai.com/api/docs/guides/text
- Meta Webhooks: https://developers.facebook.com/docs/graph-api/webhooks/getting-started
- WhatsApp Cloud API: https://developers.facebook.com/docs/whatsapp/cloud-api/overview
