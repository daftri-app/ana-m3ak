-- Ana m3ak: initial multi-store schema for Supabase/Postgres.
create extension if not exists pgcrypto;

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  business_type text,
  reply_language text default 'Moroccan Darija',
  agent_instructions text,
  whatsapp_phone_number_id text unique,
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  description text,
  price numeric(12,2) not null default 0,
  currency text not null default 'MAD',
  stock integer not null default 0 check (stock >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  customer_phone text not null,
  whatsapp_message_id text unique,
  direction text not null check (direction in ('inbound','outbound')),
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists products_store_id_idx on public.products(store_id);
create index if not exists messages_store_customer_idx on public.messages(store_id, customer_phone, created_at desc);

-- Enable RLS. The service-role key is server-only and bypasses RLS.
alter table public.stores enable row level security;
alter table public.products enable row level security;
alter table public.messages enable row level security;

-- No public policies are created intentionally. Add authenticated dashboard
-- policies only after implementing sign-in and verifying store membership.
