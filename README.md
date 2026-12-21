# Mohamed Reda Sneakers
Sneaker colourway-selector store (Aero Drift hero design) with Mohamed's 5 Vendoor products.
## Run
```
node server.js
```
Open http://localhost:3000 — admin at http://localhost:3000/#admin
Admin sign-in: the email Mohamed set; password stored only as a scrypt hash (change via ADMIN_PASSWORD_HASH env).
## Features
- Hero exactly per prompt: themes re-colour per shoe colourway, wheel stepping, selector rail + Select pill, colour dots change the shoe, sizes, parallax/float, intro, add-to-bag flyer, mobile fitted layout, reduced motion.
- Shop all, bag, checkout COD — customer account required to order.
- Backend (zero npm deps): auth (scrypt + httpOnly sessions), idempotent orders saved before Vendoor/email, stock + per-colour size validation, order tracking, journey tracking, abandoned carts + reminder emails, newsletter/contact.
- Admin: overview, orders with status buttons (confirmed/preparing/shipped/delivered/cancelled, customer emailed each change), Vendoor forward status + re-forward, product editing (name/price/stock/sizes/description/colours+images JSON/active), add product, Vendoor catalog import, customers, abandoned carts, journey events, shipping prices, email outbox.
- Vendoor API (Atlas pattern, real endpoints): login /api/easy/orders/login, categories/products import, public cities/shipping, order forward /api/create/order with self-healing missing-key retry. **No API token needed:** set only VENDOOR_EMAIL + VENDOOR_PASSWORD on the host — server logs in via /api/easy/orders/login, receives data.api_token, caches it, and re-logs-in automatically on 401 (exactly Atlas lib/vendoor). VENDOOR_API_TOKEN is an optional alternative; leave it blank (if set it takes precedence and cannot auto-renew). VENDOOR_DRY_RUN=1 tests without real orders; set VENDOOR_DRY_RUN=0 to forward real orders/import.
- Shipping: live-checked from Vendoor cities API — Cairo 45 EGP, Beheira 50, North Sinai 45; governorates Vendoor lists as 0 use editable default base 80 EGP (admin > Shipping). Free over 1,500 EGP.
- Email: Resend when RESEND_API_KEY set; otherwise stored in admin Emails outbox.

## Vercel
`api/index.js` exports the server handler; `vercel.json` rewrites all routes to it
and bundles index/seed/db. Catalogue falls back to embedded `seed.js` /
`products-seed.js` when the API or DB file is unavailable, so the hero loads
locally, on Vercel, and even from file://. Supabase: see SUPABASE.md +
supabase/schema.sql (optional; store works without it).
