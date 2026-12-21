# Supabase setup — Mohamed Reda Sneakers

The store works **without** Supabase (embedded seed catalogue of the 5 products).
Supabase is for persistent products/orders/customers on Vercel, where the local
JSON file does not survive redeploys.

## 1. Create the project
1. supabase.com → New project → name `sneakers-store`, region Frankfurt.
2. Set a strong database password and save it somewhere safe.
3. Settings → API: copy Project URL, `anon` key, `service_role` key.

## 2. Create tables (SQL)
Dashboard → SQL Editor → New query → paste all of `supabase/schema.sql` → Run.
Creates: products, customers, orders, carts, journey_events, email_outbox,
shipping_rates, with RLS (public read only for active products + shipping;
everything else server-only via service_role).

## 3. Storage bucket for product images
Yes — Storage is part of Supabase. Dashboard → Storage → New bucket:
- Name: `product-images`
- Public bucket: ON (product photos are public; uploads stay server/admin only)
Upload images there and put the public URL in a product colour's `image` field.
Current product images are embedded data URIs, so the bucket is only needed
for new/edited product photos.

## 4. Environment variables (Vercel → Settings → Environment Variables)
```
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=<anon key>
SUPABASE_SERVICE_ROLE_KEY=<service_role key — server only, never in browser>
```
When `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are set and the products
table has rows, `/api/products` serves the catalogue from Supabase; otherwise
it falls back to the embedded seed automatically.

## 5. Seed the products table (optional, after SQL)
Insert the 5 products in Table Editor → products, or ask Muse to generate the
insert SQL from `seed.js`. Until rows exist, the seed fallback keeps the shop live.
