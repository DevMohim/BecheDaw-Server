# BecheDaw API Server

Express + TypeScript + MongoDB backend for **BecheDaw.com** — a role-based
marketplace for buying and selling pre-owned goods. The Next.js client lives in
the sibling [`web`](../web) repository.

## Live URL

| Service | URL |
| --- | --- |
| API | https://beche-daw-server.vercel.app (local: <http://localhost:8000>) |

Repository: [DevMohim/BecheDaw-Server](https://github.com/DevMohim/BecheDaw-Server)

## What it does

- Authentication and sessions via **BetterAuth** (MongoDB adapter) with the JWT
  plugin. Every protected route verifies the Bearer token and loads the fresh
  user from MongoDB (`verifyToken` + `requiredRole`).
- Role and status enforcement: `user`, `seller` (must be `sellerStatus: approved`
  for seller actions), `admin`. Banned users are rejected.
- Owns all marketplace logic: listings, categories, orders, wishlist, reviews,
  seller applications, uploads, dashboards, and Stripe payments.
- **BecheDaw AI shopping assistant** (`POST /api/v1/chat`, alias
  `POST /api/ai/chat`): Gemini-powered, grounded only in `approved`/`active`
  listings fetched from MongoDB for the parsed intent (safe public fields),
  streamed to the client with Server-Sent Events, rate-limited, and returns a
  clear error when not configured.
- All search, filtering, sorting, pagination, and analytics run in MongoDB —
  dashboard metrics use aggregation pipelines, never client-side reductions.

## Tech stack

Node.js · Express 5 · TypeScript · MongoDB driver · BetterAuth · Stripe ·
Cloudinary · Multer · Zod · CORS · tsx/nodemon.

## API overview

Base path: `/api/v1`

| Area | Endpoints |
| --- | --- |
| Uploads | `POST /upload/image` (auth required; Cloudinary) |
| Assistant | `POST /chat` and canonical alias `POST /api/ai/chat` (public, SSE stream; outside `/api/v1`) |
| Users (admin) | `GET /allUsers`, `GET /allUsers/users`, `PATCH /allUsers/users/:id`, `GET /allUsers/sellers`, `PATCH /allUsers/sellers/:id` |
| Categories | `GET /categories`, `GET /categories/:slug`, `POST`, `PATCH /:id`, `DELETE /:id` |
| Listings | `GET /listings` (public browse), `GET /listings/:id`, `GET /listings/admin`, `GET /listings/mine`, `GET /listings/mine/:id`, `POST /listings`, `PUT /listings/:id`, `PATCH /listings/:id`, `DELETE /listings/:id` |
| Orders | `POST /orders`, buyer/seller/admin order lists, `PATCH` status updates |
| Payments | `POST /payments/init`, `GET /payments/admin` |
| Stripe webhook | `POST /api/payments/webhook` (outside `/api/v1`, raw body) |
| Dashboard | `/dashboard/admin/overview`, `/dashboard/seller/overview`, `/dashboard/user/overview` (mounted at `/api/v1/dashboard` and `/api/dashboard`) |
| Wishlist | `GET /wishlist`, `GET /wishlist/count`, `PATCH /wishlist/toggle/:listingId` |
| Seller applications | create/read/update under `/seller-applications` |
| Reviews | `POST /reviews`, `GET /reviews/mine`, admin list, `GET /reviews/listing/:listingId`, `DELETE /reviews/:id` |

Authorization rules: admin routes require `role: "admin"`; seller routes require
an approved seller; ownership (listing/order/buyer/seller) is always checked from
the token-backed user, never from client-supplied ids or prices.

## Local setup

Requirements: Node.js 20+, npm, MongoDB (local or Atlas), and Stripe test keys.

```bash
npm install
npm run seed:categories
npm run seed:demo      # demo admin / approved seller / buyer accounts
npm run dev
```

### Environment variables (`Server/.env`)

| Variable | Description |
| --- | --- |
| `PORT` | API port (default `8000`) |
| `NODE_ENV` | `development` / `production` / `test` |
| `DB_NAME` | MongoDB database name |
| `MONGODB_URI` | MongoDB connection string |
| `DB_PASSWORD` | Optional password placeholder for the URI |
| `BETTER_AUTH_SECRET` | Must match the web app's secret |
| `BETTER_AUTH_URL` | Public client URL used by BetterAuth |
| `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` | Image uploads |
| `STRIPE_SECRET_KEY` | Stripe test/live secret key |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for the webhook endpoint |
| `STRIPE_PUSBLISHER_KEY` | Publishable key (name preserved from existing `.env`; unused server-side) |
| `CLIENT_URL` | Explicit CORS allowlist **and** Stripe redirect base URL; comma-separated origins supported |
| `NEXT_PUBLIC_CLIENT_URL` | Legacy fallback for the same purpose |
| `GEMINI_API_KEY` / `GEMINI_API_MODEL` | Google Gemini credentials/model for the BecheDaw Assistant (required for chat; unset → 503) |

See [`.env.example`](./.env.example) for a ready-to-copy template.

### npm scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start the API with tsx watch |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run start` | Run the compiled server (`dist/server.js`) |
| `npm run type-check` | `tsc --noEmit` |
| `npm run seed:categories` | Seed default categories (idempotent) |
| `npm run seed:demo` | Create/refresh the documented demo Admin, Approved Seller, and Buyer accounts |

## Stripe setup

Checkout is created server-side from the order amount stored in MongoDB.
**BDT** is the presentment currency (verified against Stripe test mode).

Register this exact webhook URL in Stripe (Dashboard → Developers → Webhooks) and
subscribe to `checkout.session.completed`:

```
Production : https://beche-daw-server.vercel.app/api/payments/webhook
Local CLI  : stripe listen --forward-to localhost:8000/api/payments/webhook
```

The endpoint is intentionally mounted **outside `/api/v1`** and **before**
`express.json()` so signature verification receives the raw request body.

## CORS

`CLIENT_URL` (comma-separated) is the explicit allowlist used by the `cors`
middleware, e.g.:

```env
CLIENT_URL=https://beche-daw.vercel.app,http://localhost:3000
```

Requests without an `Origin` header (curl, server-to-server) are allowed;
unlisted browser origins receive no CORS headers.

## Demo credentials

The demo Admin / Approved Seller / Buyer accounts and their passwords are
documented in the [client README](../web/README.md#demo-credentials). They are
provisioned by `npm run seed:demo` (idempotent; use it on a fresh database).

## Key npm packages

| Package | Why |
| --- | --- |
| `express` | HTTP API framework |
| `mongodb` | Native MongoDB driver and aggregation pipelines |
| `better-auth`, `@better-auth/mongo-adapter` | Auth/session provider and JWT verification |
| `stripe` | Checkout sessions and webhook verification |
| `@google/genai` | Google Gemini calls for the BecheDaw shopping assistant |
| `cloudinary`, `multer` | Image upload and storage |
| `zod` | Request payload validation |
| `cors` | Origin allowlist |
| `dotenv` | Environment configuration |
| `tsx`, `nodemon` | Dev runner |
| `typescript` | Type checking and `dist` build |

## Deployment notes

- Run `npm run build` then `npm run start` (or your host's equivalent). `dist/`
  is generated and git-ignored — do not commit build output.
- Set `CLIENT_URL=https://beche-daw.vercel.app` (comma-separated list supported)
  and `NODE_ENV=production`.
- Set `GEMINI_API_KEY` and `GEMINI_API_MODEL`; otherwise the assistant endpoint
  returns 503 "not configured".
- Set the Stripe webhook endpoint to the deployed URL
  (`https://beche-daw-server.vercel.app/api/payments/webhook`) and copy its
  signing secret into `STRIPE_WEBHOOK_SECRET`.
- MongoDB Atlas must allow your host's IPs.
- Run `npm run seed:demo` against the production database once so the documented
  demo credentials exist.

## Roadmap

- Full sample marketplace seed (demo listings, orders, and reviews in addition
  to the seeded demo accounts).
- In-app notifications for listing approval and order updates.
