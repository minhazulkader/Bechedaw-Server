# Bechedaw — Backend API (`Bechedaw-Server`)

Express.js and MongoDB REST API powering **Bechedaw**, handling authentication verification, role-based access control, marketplace listings, seller onboarding, orders, BDT Stripe Checkout verification, reviews, wishlist, notifications, and analytics.

- **Live Backend API**: https://bechedaw-api-egt9.onrender.com
- **Live Frontend Website**: https://bechedaw-marketplace.vercel.app
- **Server repository**: https://github.com/minhazulkader/Bechedaw-Server
- **Client repository**: https://github.com/minhazulkader/Bechedaw-Client

## API Capabilities

- **Health**: `GET /health`
- **Users** (`/api/users`): Profile fetch/update (`http(s)` validated `image` URL), admin user listing/search, ban/unban, role management.
- **Categories** (`/api/categories`): Public listing, admin CRUD (whitelisted update fields, delete guard when listings reference a category).
- **Listings** (`/api/listings`): Public browse with search, category (`ObjectId`-guarded), condition, location, BDT price range, sort, and pagination; featured list; canonical slug + MongoDB ID lookup; seller create/edit/soft-remove with stock management; admin moderation, sorting, and featuring.
- **Seller Applications** (`/api/seller-applications`): Buyer apply (keeps buyer role until approved), own status lookup, admin review/approve/reject with status enum validation and audit timestamps.
- **Orders** (`/api/orders`): Buyer order history, seller sales (paid-only confirm/ship guard), admin filterable orders (search, status, payment status, date range), ownership-checked detail & escaped printable HTML invoice (`/:id/invoice`), status transitions & refund flags.
- **Payments** (`/api/payments`): Server-priced BDT Stripe Checkout session creation (`client_reference_id` + `customer_email`), idempotent `/checkout-verify` and optional `/webhook` verifying buyer ownership, currency, and minor-unit total, atomic stock decrement, buyer payment history, and admin transactions list.
- **Realtime Events** (`/api/events`): Role-aware authenticated SSE stream (`/stream`) and public catalog stream (`/public`).
- **Wishlist** (`/api/wishlist`): User-scoped add (duplicate `409`), list, and remove.
- **Reviews** (`/api/reviews`): Delivered-only, one-review-per-order enforcement, public listing reviews, buyer review history, and admin moderation.
- **Notifications** (`/api/notifications`): User-scoped list, mark read, and mark all read.
- **Dashboards** (`/api/dashboard`): MongoDB aggregation endpoints for Buyer (`/user`), approved Seller (`/seller`), and Admin (`/admin`).
- **Assistant Context** (`/api/assistant/context`): Tokenized search returning live approved, in-stock listings (`$and` combined stock + keyword filter).

## Tech Stack & Key npm Packages

- **Runtime & Framework**: Node.js, `express` 4, `dotenv`
- **Database**: MongoDB with `mongoose` 8
- **Auth Verification**: `jose` (Better Auth JWKS primary, pinned HS256 secret fallback) with per-request MongoDB user reload & ban check
- **Payments**: `stripe` SDK 17 (BDT Checkout Sessions + server-side verification & webhook support)
- **Security**: `helmet`, `cors`, `express-rate-limit` (600 req / 15 min), JSON limit `1mb`, `trust proxy` enabled, masked unexpected 5xx error messages

## Project Structure

```text
app/
├── server.js
├── src/
│   ├── app.js              # Express setup, middleware, route mounts, assistant context
│   ├── config/seed.js      # Seeds categories (+ optional demo listings)
│   ├── middleware/         # auth.middleware.js, errorHandler.js
│   ├── module/             # categories, dashboard, listings, notifications,
│   │                       # orders, payments, reviews, sellerApplications,
│   │                       # users, wishlist
│   └── utils/              # ApiError.js, notify.js
└── .env.example
```

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy environment template and configure values (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. Optional: seed default categories (adds demo listings only if `DEMO_SELLER_EMAIL` matches an approved seller):
   ```bash
   npm run seed
   ```
4. Start the server:
   ```bash
   npm run dev     # development (nodemon)
   npm run start   # production (node server.js)
   ```

## Environment Variables

Configure these in `.env` locally and in **Render → Environment** for production:

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | Optional | HTTP port (defaults to `5000`; Render sets this automatically) |
| `MONGODB_URI` | Yes | MongoDB connection string pointing to the `bechedaw` database (shared with frontend) |
| `BETTER_AUTH_URL` | Yes | Frontend origin used to resolve JWKS at `<BETTER_AUTH_URL>/api/auth/jwks` |
| `BETTER_AUTH_SECRET` | Yes | Shared secret matching `Bechedaw-Client` (HS256 fallback) |
| `FRONTEND_URL` | Yes | Primary frontend origin used for Stripe redirect fallbacks |
| `CORS_ORIGIN` | Yes | Comma-separated allowed frontend origins (no trailing slashes required) |
| `STRIPE_SECRET_KEY` | For payments | Stripe secret key (`sk_test_...` for test mode); checkout returns `503` if unset |
| `STRIPE_WEBHOOK_SECRET` | Optional | Stripe webhook signing secret (`whsec_...`) for `POST /api/payments/webhook` |
| `STRIPE_SUCCESS_URL` | Optional | Override success redirect (must include `{CHECKOUT_SESSION_ID}`) |
| `STRIPE_CANCEL_URL` | Optional | Override cancel redirect (e.g. `<FRONTEND_URL>/listings?payment=cancelled`) |
| `DEMO_SELLER_EMAIL` | Optional | Used only by `npm run seed` to attach sample listings to an approved seller |

### MongoDB Configuration Notes
- Use the **exact same** `MONGODB_URI` (including the `/bechedaw` database path) on both `Bechedaw-Client` and `Bechedaw-Server`.
- Better Auth creates and manages `user`, `session`, `account`, and `verification` collections; Mongoose maps the same `user` collection and manages marketplace collections.

## Verification Commands

```bash
npm run check   # syntax check on server.js + loads src/app without crashing
npm run start   # verify GET http://localhost:5000/health returns {"ok":true,"service":"bechedaw-api"}
```

## Deployment Notes (Render)

- Create a **Web Service** connected to `Bechedaw-Server`.
- Build command: `npm install`
- Start command: `npm run start`
- Health check path: `/health`
- Set `CORS_ORIGIN`, `FRONTEND_URL`, and `BETTER_AUTH_URL` to your deployed HTTPS frontend URL (no `localhost`).
- Ensure MongoDB Atlas Network Access allows Render outbound connections.
