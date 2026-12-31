# Bechedaw — Server API

The backend API for Bechedaw, a community-based multi-vendor marketplace. It manages authentication verification, users, products, orders, payments, and marketplace operations.

**Repositories:** [Client](https://github.com/minhazulkader/Bechedaw-Client) · [Server](https://github.com/minhazulkader/Bechedaw-Server)

## Features

- JWT/JWKS authentication verification
- Role-based authorization for Buyer, Seller, and Admin
- Product and category management
- Product search, filtering, sorting, and pagination
- Order creation and management
- Seller order processing
- Admin marketplace management
- MongoDB-based dashboard analytics
- Stripe Checkout and server-side payment verification
- ImgBB image upload integration
- Gemini API integration
- Real-time updates using Server-Sent Events (SSE)
- Centralized error handling and input validation

## Technology Stack

- Node.js
- Express.js
- TypeScript
- MongoDB
- JWT / JWKS
- jose
- Stripe
- ImgBB
- Google Gemini API

## Project Structure

```text
app/
├── src/
│   ├── config/
│   ├── controllers/
│   ├── middleware/
│   ├── models/
│   ├── routes/
│   ├── services/
│   └── ...
├── package.json
└── README.md
```

## Installation

**Requirements:** Node.js, npm, and MongoDB.

```bash
git clone https://github.com/minhazulkader/Bechedaw-Server.git
cd Bechedaw-Server
npm install
```

Create a `.env` file in the project root:

```env
PORT=
NODE_ENV=

MONGODB_URI=
MONGODB_DATABASE=

AUTH_ISSUER=
AUTH_AUDIENCE=
AUTH_JWKS_URL=
AUTH_JWT_ALGORITHM=

STRIPE_SECRET_KEY=
STRIPE_PRICE_ID=

IMGBB_API_KEY=

FRONTEND_URL=
```

Never commit `.env` files or expose private credentials.

## Run Locally

```bash
npm run dev
```

Check the backend health endpoint:

```text
http://localhost:5000/health
```

Use the configured port if it differs from `5000`.

## Authentication & Authorization

The backend verifies JWTs using `jose` and the Better Auth JWKS endpoint.

- Better Auth is configured only in the Next.js frontend.
- Express verifies JWT signatures and validates the relevant token claims.
- User roles and permissions are retrieved from MongoDB.
- Protected endpoints enforce server-side role and ownership checks.

| Role | Permissions |
|---|---|
| Buyer | Access personal orders, wishlist, reviews, and payments |
| Seller | Manage own listings and relevant customer orders |
| Admin | Manage users, products, and marketplace operations |

Frontend role information is never trusted for backend authorization.

## API Overview

The backend provides endpoints for:

| Area | Responsibility |
|---|---|
| Users | Profiles, account information, and user management |
| Products | Listings, search, filters, and product management |
| Orders | Order creation, tracking, and status updates |
| Wishlist | Buyer wishlist management |
| Reviews | Product reviews and ratings |
| Payments | Checkout creation and payment verification |
| Dashboard | Buyer, Seller, and Admin statistics |
| Upload | Image upload and validation |
| Events | Real-time notifications and synchronization |

## Stripe Payment Flow

Bechedaw uses Stripe Checkout with server-side payment verification.

1. The authenticated user requests a Checkout Session.
2. The backend creates the session using Stripe.
3. The user completes payment through Stripe Checkout.
4. Stripe redirects the user to the frontend success page.
5. The backend retrieves and verifies the actual Checkout Session directly from Stripe.
6. The backend validates payment ownership and status before updating the corresponding MongoDB records.

**Important:** Payment verification does not use Stripe webhooks. The backend is the source of truth for payment status.

## Database

MongoDB stores marketplace information, including:

- Users and roles
- Product listings
- Orders
- Payments
- Reviews
- Wishlist
- Notifications

Database access, ownership checks, and protected operations are handled by the backend.

## Deployment

The backend is intended for Render deployment.

Before deployment:

- Configure MongoDB Atlas credentials.
- Set the production environment variables.
- Configure CORS for the frontend domain.
- Set the correct JWT issuer, audience, and JWKS URL.
- Configure Stripe and ImgBB credentials.
- Verify the health endpoint.
- Test authenticated API requests and payment verification.

**Live API:** [Add Deployed Backend URL]

**Frontend:** [Bechedaw-Client](https://github.com/minhazulkader/Bechedaw-Client)

---

**Bechedaw** — Community Buy & Sell Marketplace.
