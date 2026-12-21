-- Mohamed Reda Sneakers — Supabase schema
-- Run once in Supabase Dashboard > SQL Editor > New query > Run.
-- Then create Storage bucket "product-images" (public) — see SUPABASE.md.

create extension if not exists pgcrypto;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  vendoor_id bigint,
  name text not null,
  price numeric(10,2) not null check (price >= 0),
  compare_at_price numeric(10,2) check (compare_at_price is null or compare_at_price >= 0),
  stock int,
  active boolean not null default true,
  category text,
  sizes jsonb not null default '[]'::jsonb,
  fit text,
  description text,
  colours jsonb not null default '[]'::jsonb, -- [{name,image,theme}]
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text unique not null,
  phone text,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name text not null,
  customer_email text,
  customer_phone text not null,
  governorate text,
  area text,
  address text,
  items jsonb not null default '[]'::jsonb,
  subtotal numeric(10,2) not null default 0,
  shipping_cost numeric(10,2) not null default 0,
  total numeric(10,2) not null default 0,
  status text not null default 'pending'
    check (status in ('pending','confirmed','preparing','shipped','delivered','cancelled')),
  vendoor_status text not null default 'pending',
  vendoor_order_id text,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.carts (
  id uuid primary key default gen_random_uuid(),
  session_key text unique not null,
  email text,
  items jsonb not null default '[]'::jsonb,
  total numeric(10,2) not null default 0,
  reminded boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.journey_events (
  id bigint generated always as identity primary key,
  type text not null,
  product_slug text,
  email text,
  session_key text,
  created_at timestamptz not null default now()
);

create table if not exists public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient text,
  subject text,
  html text,
  sent boolean not null default false,
  status int,
  error text,
  created_at timestamptz not null default now()
);

create table if not exists public.shipping_rates (
  governorate text primary key,
  cost numeric(10,2) not null check (cost >= 0)
);

insert into public.shipping_rates (governorate, cost) values
  ('Cairo',45),('Beheira',50),('North Sinai',45)
on conflict (governorate) do nothing;

-- Row Level Security: public may READ active products + shipping only.
-- All writes go through the server with the service_role key (bypasses RLS).
alter table public.products enable row level security;
alter table public.customers enable row level security;
alter table public.orders enable row level security;
alter table public.carts enable row level security;
alter table public.journey_events enable row level security;
alter table public.email_outbox enable row level security;
alter table public.shipping_rates enable row level security;

drop policy if exists "public read active products" on public.products;
create policy "public read active products" on public.products
  for select using (active = true);

drop policy if exists "public read shipping" on public.shipping_rates;
create policy "public read shipping" on public.shipping_rates
  for select using (true);
-- No public policies on customers/orders/carts/journey_events/email_outbox:
-- anon/authenticated keys get no access; service_role (server only) does.

-- Migration for tables created by an earlier version of this file
-- (safe to re-run; adds any column the current code writes).
alter table public.products add column if not exists compare_at_price numeric(10,2);
alter table public.products add column if not exists vendoor_id bigint;
alter table public.products add column if not exists stock int;
alter table public.products add column if not exists active boolean not null default true;
alter table public.products add column if not exists category text;
alter table public.products add column if not exists sizes jsonb not null default '[]'::jsonb;
alter table public.products add column if not exists fit text;
alter table public.products add column if not exists description text;
alter table public.products add column if not exists colours jsonb not null default '[]'::jsonb;
alter table public.products add column if not exists sort_order int not null default 0;
alter table public.products add column if not exists created_at timestamptz not null default now();
alter table public.products add column if not exists updated_at timestamptz not null default now();
notify pgrst, 'reload schema';
