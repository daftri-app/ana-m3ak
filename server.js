import "dotenv/config";
import express from "express";
import OpenAI from "openai";
import { createClient } from "@supabase/supabase-js";

const app = express();
app.use(express.json({ limit: "1mb" }));

const required = [
  "WEBHOOK_VERIFY_TOKEN", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_GRAPH_VERSION",
  "OPENAI_API_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"
];
for (const key of required) {
  if (!process.env[key]) console.warn(`Missing environment variable: ${key}`);
}

const supabase = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  : null;
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;

app.get("/health", (_req, res) => res.json({ ok: true, service: "ana-m3ak-api" }));

// Meta webhook verification handshake.
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === process.env.WEBHOOK_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// Acknowledge quickly; process the message after returning 200 to Meta.
app.post("/webhook", (req, res) => {
  res.sendStatus(200);
  processWebhook(req.body).catch((err) => console.error("Webhook processing failed:", err));
});

async function processWebhook(body) {
  if (!supabase || !openai) throw new Error("Supabase/OpenAI environment is not configured");
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      const value = change.value ?? {};
      const phoneNumberId = value.metadata?.phone_number_id;
      const messages = value.messages ?? [];
      for (const message of messages) {
        if (message.type !== "text" || !message.text?.body || !phoneNumberId) continue;
        await handleIncomingText({ phoneNumberId, from: message.from, text: message.text.body, waMessageId: message.id });
      }
    }
  }
}

async function handleIncomingText({ phoneNumberId, from, text, waMessageId }) {
  // Map the receiving WhatsApp phone number to exactly one store (tenant).
  const { data: store, error: storeError } = await supabase
    .from("stores").select("*").eq("whatsapp_phone_number_id", phoneNumberId).maybeSingle();
  if (storeError) throw storeError;
  if (!store) {
    console.warn("No store configured for WhatsApp phone_number_id:", phoneNumberId);
    return;
  }

  // Deduplicate Meta webhook retries.
  const { error: insertError } = await supabase.from("messages").insert({
    store_id: store.id, customer_phone: from, whatsapp_message_id: waMessageId,
    direction: "inbound", body: text
  });
  if (insertError?.code === "23505") return;
  if (insertError) throw insertError;

  const { data: products, error: productsError } = await supabase
    .from("products").select("name, description, price, currency, stock")
    .eq("store_id", store.id).eq("active", true).limit(80);
  if (productsError) throw productsError;

  const catalog = (products ?? []).map(p =>
    `- ${p.name}: ${p.price} ${p.currency}; stock: ${p.stock}; ${p.description ?? ""}`
  ).join("\n") || "No products have been added yet.";

  const instructions = [
    `You are the WhatsApp sales assistant for "${store.name}".`,
    `Store type: ${store.business_type || "general store"}.`,
    `Reply in ${store.reply_language || "Moroccan Darija"} unless the customer uses another language.`,
    "Be warm, concise, and truthful. Only use the catalog facts below.",
    "Never invent prices, availability, delivery fees, or delivery times.",
    "If asked about something not listed, say the store owner must confirm.",
    "Do not claim an order is placed or paid. This version cannot create orders.",
    `Store instructions: ${store.agent_instructions || "None"}.`,
    `CATALOG:\n${catalog}`
  ].join("\n\n");

  const result = await openai.responses.create({
    model: process.env.OPENAI_MODEL || "gpt-6.3-astra",
    instructions,
    input: text,
    max_output_tokens: 220
  });
  const reply = (result.output_text || "سمح ليا، ما قدرتش نجاوبك دابا. غادي نخلي صاحب المتجر يتواصل معاك.").trim();

  await sendWhatsAppText({ to: from, body: reply });
  const { error: outError } = await supabase.from("messages").insert({
    store_id: store.id, customer_phone: from, direction: "outbound", body: reply
  });
  if (outError) throw outError;
}

async function sendWhatsAppText({ to, body }) {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!phoneNumberId) throw new Error("WHATSAPP_PHONE_NUMBER_ID is missing");
  const version = process.env.WHATSAPP_GRAPH_VERSION;
  const response = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body }
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`WhatsApp API error ${response.status}: ${JSON.stringify(data)}`);
  return data;
}

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Ana m3ak API listening on ${port}`));
