-- Sneakers store migration: run once in Supabase Dashboard > SQL Editor > Run.
-- Fixes: Supabase 400 "Could not find the 'compare_at_price' column of
-- 'products' in the schema cache" on product import.
-- The site already imports fine without this; running it moves the
-- discount price into its proper column. Safe to re-run.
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
