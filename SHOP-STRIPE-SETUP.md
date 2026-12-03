# Crawlmates coin shop and Stripe setup

This branch adds persistent account coins, paid creator skin listings, and Stripe-hosted coin-pack checkout. It builds on the existing Supabase account and skin marketplace.

## Features

- Persistent coin wallet per Crawlmates account; run gold stays separate.
- Creators can set a coin price on their own uploaded skins. Set price to 0 to make a listing free.
- Buyers spend coins through a database transaction; the seller receives the coins.
- Fixed coin packs are purchased using Stripe Checkout. A verified webhook credits coins once per Checkout Session.
- No Stripe secret or Supabase service-role key is included in browser code.

## 1. Apply the database migration

In the existing Supabase project, open **SQL Editor → New query**, paste all of `shop-setup.sql`, and run it. Run the existing `supabase-setup.sql` first if you have not already set up accounts and the skin marketplace.

Existing skins start free. Existing account balances start at zero. Re-running the migration preserves balances and prices.

## 2. Create Stripe prices

Use Stripe **test mode** first. Create three one-time products/prices in USD. The pack quantities are fixed in the Edge Functions:

| Pack ID | Coins | Price ID secret |
| --- | ---: | --- |
| `small` | 500 | `STRIPE_PRICE_SMALL` |
| `medium` | 1,200 | `STRIPE_PRICE_MEDIUM` |
| `large` | 2,800 | `STRIPE_PRICE_LARGE` |

Choose the dollar price in Stripe and copy each Price ID (`price_...`). The browser sends only the pack ID; the server chooses the configured Stripe Price ID and coin quantity.

## 3. Deploy Supabase Edge Functions

Install the Supabase CLI, log in, and link the existing project:

```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REF
```

Set these Edge Function secrets (use a restricted Stripe API key with Checkout Session permissions; keep it server-side):

- `STRIPE_SECRET_KEY` — restricted Stripe key (test-mode key while testing)
- `STRIPE_WEBHOOK_SECRET` — signing secret for the webhook endpoint
- `STRIPE_PRICE_SMALL`, `STRIPE_PRICE_MEDIUM`, `STRIPE_PRICE_LARGE` — Stripe Price IDs
- `SITE_URL` — `https://juskpelu.github.io/play-crawlmates`

Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to deployed functions.

```sh
supabase secrets set STRIPE_SECRET_KEY=... STRIPE_WEBHOOK_SECRET=... STRIPE_PRICE_SMALL=price_... STRIPE_PRICE_MEDIUM=price_... STRIPE_PRICE_LARGE=price_... SITE_URL=https://juskpelu.github.io/play-crawlmates
supabase functions deploy create-checkout-session
supabase functions deploy stripe-webhook --no-verify-jwt
```

Function source paths:

- `supabase/functions/create-checkout-session/index.ts`
- `supabase/functions/stripe-webhook/index.ts`

## 4. Configure Stripe webhook

In Stripe Developers → Webhooks, add this endpoint:

`https://sulldyestqgafgiyjjxx.supabase.co/functions/v1/stripe-webhook`

Subscribe to:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`

Copy the endpoint signing secret into `STRIPE_WEBHOOK_SECRET` and update the Supabase secret.

The checkout endpoint keeps Supabase JWT verification enabled and also validates the Crawlmates account token against the database. The webhook uses `--no-verify-jwt` because Stripe does not send Supabase credentials; it verifies Stripe's signature itself, retrieves the canonical Checkout Session from Stripe, checks its paid status, configured Price ID, currency, and line item, then calls a service-role-only database function. Replayed events cannot credit the same Checkout Session twice.

## 5. Test the flow

1. Open the game and sign in through **ACCOUNT**.
2. Choose **COIN SHOP** on the title screen and select a pack. Stripe Checkout should open in test mode.
3. Complete a Stripe test payment. Wait for the webhook to run, then reopen **COIN SHOP** to refresh your wallet.
4. Upload a skin from **Customize Hero → Marketplace → My Skins**.
5. Open your uploaded skin and choose **SET COIN PRICE**.
6. Sign in with a second test account, open the marketplace, select the paid skin, and choose **BUY FOR ... COINS**.

## Important before real payments

- Never put Stripe API keys, webhook secrets, or the Supabase service-role key in `config.js`, `index.html`, or any browser bundle.
- Never grant coins from a success-page redirect or client-supplied amount.
- Refunds and disputes are not automatically reversed in this first version. Decide on and implement a refund/chargeback policy before selling packs for real money.
- Test webhook retries, duplicate deliveries, insufficient balances, seller payouts in coins, and skin moderation before launch.
