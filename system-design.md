# Escrow Pay Links — System Design & Architecture

> **Status:** Implemented (Phases 0–6 Complete)  
> **Related Docs:** [`intent.md`](./intent.md) · [`plan.md`](./plan.md) · [`production-notes.md`](./production-notes.md) · [`.design/design-spec.md`](./.design/design-spec.md)  
> **Stack:** Next.js 16 (App Router) + Neon Postgres + Prisma 7 + **Neon Auth (Managed Better Auth)** + **Privy (Stellar Server Wallets)** + **Paystack (Test Mode)** + Stellar Testnet

---

## 1. Locked Architectural Decisions

| Area | Decision | Rationale |
| --- | --- | --- |
| **Auth** | **Neon Auth** (`@neon/auth/next/server` + `@neon/auth/next`) | Managed Better Auth living in Neon's `neon_auth` schema. Zero auth table boilerplate, automatic auth branching with DB branches, and `Vendor` business profile in `public`. |
| **Wallet Custody** | **Privy Test Tier** (`chain_type: "stellar"`, Tier 2 Ed25519 `raw_sign`) | Private keys for vendor and buyer Stellar accounts live inside Privy's TEE—**zero Stellar user/order private keys stored in Postgres**. Keeps the wallet layer production-shaped from Day 1. |
| **Naira Payment Rail** | **Paystack Test Mode** (`/transaction/initialize`, Bank Transfer + Card + USSD, `charge.success` webhook + verify callback) | Buyers get a real Nigerian Paystack checkout with test-mode Bank Transfer simulation. Dual idempotent verification (webhook + redirect verify) works seamlessly on both `localhost` and Vercel. |
| **Buyer Checkout UX** | Inline checkout on `/p/[slug]` with **required valid `buyerEmail`** + structured Nigerian address (`street`, `city`, `state`, optional `landmark`) | Zero signup/password while satisfying Paystack email validation, delivering payment receipts, and capturing courier-ready Nigerian addresses. |
| **Release Code UX** | Store **`codeHash`** (HMAC-SHA256) + **`codeEnc`** (AES-256-GCM) | Verifies vendor input securely (`timingSafeEqual`, locked at 5 attempts) while letting buyers reopen/refresh `/o/[token]` in WhatsApp's mobile browser without losing their 6-digit code. |
| **Escrow Funding Tx** | **Single atomic Stellar tx (`mintAndCreate`)** combining `ISSUER` mint + buyer `createClaimableBalance` | Cuts Horizon confirmation time from ~10s to ~5s (safe under Vercel Hobby's 10s limit) and prevents half-completed state. Separate `mintTestNgn()` and `escrow.create()` remain available for smoke scripts. |
| **Product Photos** | **Image URL** field + live `16:10` preview (`object-contain` on product cards) | Fastest path with zero external storage setup; see `production-notes.md` for Cloudflare R2 direct upload upgrade path. |
| **Disputes Past Deadline** | **Strict on-chain timer** (`ESCROW` valid only before `deadline`) | Preserves the trustless guarantee on Stellar. If a `DISPUTED` order passes its deadline unresolved, buyer can claim refund and `/admin` disables arbitration controls. |
| **Delivery Window Units** | Store **`windowMinutes`** on `Product` (`2` to `43200` minutes) | Supports presets (`2m` test, `24h`, `48h`, `72h`, `7d`) **and** custom seller-defined windows up to 30 days. |

---

## 2. Tech Stack

| Layer | Choice | Details |
| --- | --- | --- |
| **Framework** | Next.js 16 (App Router) + TypeScript | React Server Components for `/p/[slug]` (`generateMetadata()` OG tags for WhatsApp) and `/dashboard`; Route Handlers for APIs & webhooks; `src/proxy.ts` for route protection; `export const instant = false` on dynamic/auth routes (`cacheComponents: true`). |
| **Styling** | Tailwind CSS v4 | Warm Editorial Minimalism tokens (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono`) optimized for mobile WhatsApp browsers and desktop dashboards. |
| **Database & ORM** | PostgreSQL (Neon) + Prisma 7 | `DATABASE_URL` (pooled `-pooler`, normalized to `sslmode=verify-full` via `@prisma/adapter-pg` in `src/lib/prisma.ts`) for runtime; `DATABASE_URL_UNPOOLED` via `prisma.config.ts` for `prisma migrate`. App tables live in `public`; Neon Auth manages `neon_auth`. |
| **Authentication** | **Neon Auth** (`@neon/auth`) | Managed Better Auth via `createNeonAuth()`, `auth.getSession()`, `auth.middleware()`, and custom Warm Editorial auth pages (`/login`, `/signup`). |
| **Wallets & Signing** | **Privy Server Wallets** (Privy REST API) | Creates Stellar Ed25519 wallets inside Privy's TEE and signs Stellar tx hashes via `raw_sign`. |
| **Payments** | **Paystack (Test Mode)** (`sk_test_...`) | Nigerian checkout (`bank_transfer`, `card`, `ussd`), signed `x-paystack-signature` (HMAC-SHA512) webhooks + `/transaction/verify/:reference`. |
| **Blockchain** | `@stellar/stellar-sdk` (Testnet) | Server-only under `src/server/stellar/`. Horizon REST API + Claimable Balances behind `EscrowService`. |
| **Validation** | `zod` | Strict runtime validation for API inputs and env variables. |
| **Hosting** | Vercel | Public HTTPS URL for WhatsApp OG crawlers, Paystack webhooks, and mobile testing. |

---

## 3. High-Level Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Surfaces"]
        VendorBrowser["Vendor Browser (/dashboard, /onboarding)"]
        BuyerPhone["Buyer Mobile Browser (/p/[slug], /o/[token])"]
        WhatsAppCrawler["WhatsApp / Social Crawler (OG Preview)"]
        AdminBrowser["Admin Browser (/admin)"]
    end

    subgraph NextApp["Next.js 16 App on Vercel"]
        NeonAuthSDK["Neon Auth Proxy & Session (@neon/auth, src/proxy.ts)"]
        SSR["App Router Pages & OG Metadata"]
        API["Domain Route Handlers (/api/vendor, /api/products, /api/orders, /api/admin)"]
        PaystackHook["Paystack Webhook & Verify (/api/webhooks/paystack, /verify-paystack)"]
        EscrowIf["EscrowService Interface"]
        StellarLib["src/server/stellar/ (Privy Signer, Mint, ClaimableBalanceEscrow)"]
    end

    subgraph External["Managed Services & Chain"]
        NeonAuthSvc["Neon Auth Service (Managed Better Auth)"]
        NeonDB[("Neon Postgres (public + neon_auth)")]
        PrivyTEE["Privy TEE (Stellar Ed25519 Server Wallets)"]
        PaystackAPI["Paystack Test API & Checkout"]
        Horizon["Stellar Testnet (Horizon API)"]
    end

    VendorBrowser --> NeonAuthSDK --> NeonAuthSvc
    VendorBrowser --> SSR
    VendorBrowser --> API
    BuyerPhone --> SSR
    BuyerPhone --> API
    BuyerPhone -->|"Pay via Bank Transfer / Card"| PaystackAPI
    PaystackAPI -->|"charge.success webhook (HMAC-SHA512)"| PaystackHook
    WhatsAppCrawler -->|"GET /p/[slug]"| SSR
    AdminBrowser --> NeonAuthSDK

    SSR --> NeonDB
    API --> NeonDB
    PaystackHook --> NeonDB
    API --> EscrowIf --> StellarLib
    PaystackHook --> EscrowIf
    StellarLib -->|"Create wallet / raw_sign(txHash)"| PrivyTEE
    StellarLib -->|"Submit signed XDR / Read Balances"| Horizon
```

---

## 4. Authentication & Vendor Onboarding (Neon Auth)

### 4.1 Setup
- **Server helper (`src/lib/auth/server.ts`):**
  ```ts
  import { createNeonAuth } from "@neon/auth/next/server";

  export const auth = createNeonAuth({
    baseUrl: process.env.NEON_AUTH_BASE_URL!,
    cookies: {
      secret: process.env.NEON_AUTH_COOKIE_SECRET!,
    },
  });
  ```
- **Client helper (`src/lib/auth/client.ts`):** Uses `@neon/auth/next` (`createAuthClient()`), wired to `src/app/api/auth/[...path]/route.ts`.
- **Auth Pages (`/signup`, `/login`):** Custom Warm Editorial email + password forms calling `authClient`.
- **Route Protection:**
  - `src/proxy.ts` (Next.js 16 proxy convention) protects `/dashboard/*`, `/onboarding`, and `/admin/*` using `auth.middleware()`.
  - Server Components & API routes verify the session with `await auth.getSession()`. Dynamic/auth pages declare `export const instant = false` for Next.js 16 `cacheComponents: true`.
  - `/admin` & `/api/admin/*` additionally check `session.user.email.toLowerCase() === process.env.ADMIN_EMAIL?.toLowerCase()`.

### 4.2 Vendor Profile & Wallet Provisioning (`/onboarding`)
Because Neon owns the `neon_auth` schema, vendor business details and Stellar wallet identifiers live in `public.Vendor` (keyed by `authUserId`):
1. New vendor signs up via Neon Auth → lands on `/dashboard`.
2. `/dashboard/layout.tsx` checks `prisma.vendor.findUnique({ where: { authUserId: session.user.id } })`.
3. If no `Vendor` record exists yet, redirects to `/onboarding`.
4. Vendor enters **Business Name** (required), **WhatsApp number** (optional), and **Instagram handle** (optional).
5. `POST /api/vendor/onboarding`:
   - Calls `createPrivyStellarAccount()` (creates Privy Stellar wallet + `TREASURY` funds it with `3 XLM` and adds `NGN` trustline in 1 Stellar transaction).
   - Inserts the `Vendor` row with `authUserId`, `email`, `businessName`, `whatsapp`, `instagram`, `stellarPublic`, and `privyWalletId`.
   - Redirects to `/dashboard` showing live `₦` balance from Horizon.

---

## 5. Stellar & Privy Wallet Sub-System (`src/server/stellar/`)

Everything Stellar and Privy lives strictly in `src/server/stellar/`. Client Components never import from it.

### 5.1 Platform Accounts (`scripts/bootstrap.ts`)
Created once via Testnet Friendbot with secrets stored in `.env.local` / Vercel:
- **`TREASURY`:** Pre-funded XLM account that pays minimum reserves (`3 XLM`) for each new vendor and buyer Stellar account.
- **`ISSUER`:** Issues the custom testnet asset `NGN` (`new Asset("NGN", ISSUER_PUBLIC)`).
- **`ESCROW`:** Holds an `NGN` trustline; claims balances before deadline for releases and admin dispute refunds.

### 5.2 Privy Stellar Server Wallets (Tier 2 `raw_sign`)
Vendor accounts (permanent, 1 per vendor) and Buyer accounts (ephemeral/one-use, 1 per order) are created as Privy Server Wallets:
1. **Create wallet:** `POST https://api.privy.io/v1/wallets` with `{ "chain_type": "stellar" }` → returns `{ id: privyWalletId, address: "G..." }`.
2. **Sign Stellar transaction (`signWithPrivy(tx, privyWalletId, publicKey)`):**
   - Compute 32-byte transaction hash: `const hashHex = "0x" + Buffer.from(tx.hash()).toString("hex")`.
   - Call Privy `raw_sign` on `privyWalletId` with `hashHex` → receives 64-byte Ed25519 signature.
   - Attach via `tx.addSignature(publicKey, signatureBytes.toString("base64"))` and submit `tx` to Horizon (base fee `1000` stroops).
3. **Provisioning (`createPrivyStellarAccount()`):**
   - Creates Privy Stellar wallet (`G...`).
   - Builds 1 atomic transaction sourced from `TREASURY`:
     1. `Operation.createAccount({ destination: newPub, startingBalance: "3" })`
     2. `Operation.changeTrust({ asset: NGN_ASSET, source: newPub })`
   - Signs with `TREASURY` keypair **and** `signWithPrivy(tx, privyWalletId, newPub)`, then submits to Horizon.
   - Reserve math: `1.0 XLM` base + `0.5 XLM` NGN trustline + `0.5 XLM` claimable balance reserve + `1.0 XLM` fee headroom = **`3.0 XLM`**.

### 5.2a Network Selection, Transaction Submission & Balance Alerts
- **Network (`config.ts`):** `STELLAR_NETWORK=testnet|mainnet` picks the passphrase and default Horizon (`horizon-testnet.stellar.org` / `horizon.stellar.org`). `STELLAR_HORIZON_URL` and `STELLAR_NETWORK_PASSPHRASE` override them; a passphrase belonging to the *other* network throws at startup, and `/api/health` fails if Horizon's `network_passphrase` differs from ours. `STELLAR_BASE_FEE` (default `1000` testnet / `10000` mainnet stroops) and `STELLAR_TX_TIMEOUT_SECONDS` (default `20`, under the 30s route `maxDuration`) are env-tunable. `scripts/bootstrap.ts` refuses to run on Mainnet.
- **No shared-sequence collisions (`submit.ts` → `submitPlatformTransaction`):** every TREASURY / ISSUER / ESCROW transaction runs inside a Postgres `pg_advisory_xact_lock` (`src/server/locks.ts`), which serialises across all serverless instances, survives crashes (released with the DB transaction) and works behind Neon's PgBouncer pooler. With `STELLAR_CHANNEL_SECRETS` set (`scripts/create-channels.ts`), the tx source is the first free channel account and the platform account only authorises the operations (`source: opSource`), giving N parallel transactions per ledger. Each attempt reloads the account; `tx_bad_seq` and unconfirmed-expired txs are rebuilt up to 3 times.
- **Horizon 504s (`submitAndConfirm`):** a 504 / 5xx / dropped connection is treated as *unknown*, never as failure. The helper polls `GET /transactions/{hash}` and re-submits the **same signed envelope** (idempotent: its sequence can only be consumed once) until it is in a ledger or its `maxTime` passes; only then is a rebuild allowed. This prevents double mints/escrows when a slow ledger used to look like an error to `confirmOrderPayment`. Buyer-sourced txs (`create`, `refund`) use `submitAndConfirm` directly.
- **Low-XLM alerts (`balances.ts`, `GET /api/cron/stellar-balances`):** computes *spendable* XLM (`balance − (2 + subentries + sponsoring − sponsored) × 0.5 − selling liabilities`) for TREASURY, ISSUER, ESCROW and each channel against `*_MIN_XLM` thresholds (defaults: TREASURY 300 / 50, ISSUER 10 / 5, ESCROW 20 / 5, CHANNEL 5 / 2 XLM on mainnet / testnet). Below threshold it raises `sendOpsAlert` (structured error log + `ALERT_WEBHOOK_URL` + email to `ALERT_EMAIL`/`ADMIN_EMAIL`) and returns 503. Vercel Cron calls it daily (`vercel.json`, `Authorization: Bearer $CRON_SECRET`); Pro plans or an external monitor can call it hourly.

### 5.3 `EscrowService` Interface & `ClaimableBalanceEscrow`

```ts
export interface EscrowService {
  create(params: {
    buyerPublicKey: string;
    buyerPrivyWalletId: string;
    amountNgn: string;
    deadlineUnix: number;
  }): Promise<{ claimableBalanceId: string; txHash: string }>;

  mintAndCreate(params: {
    buyerPublicKey: string;
    buyerPrivyWalletId: string;
    amountNgn: string;
    deadlineUnix: number;
  }): Promise<{ claimableBalanceId: string; txHash: string }>;

  release(params: {
    claimableBalanceId: string;
    vendorPublicKey: string;
    amountNgn: string;
  }): Promise<{ txHash: string }>;

  refund(params: {
    claimableBalanceId: string;
    buyerPublicKey: string;
    buyerPrivyWalletId: string;
  }): Promise<{ txHash: string }>;

  adminRefund(params: {
    claimableBalanceId: string;
    buyerPublicKey: string;
    amountNgn: string;
  }): Promise<{ txHash: string }>;

  status(claimableBalanceId: string): Promise<"OPEN" | "CLAIMED" | "UNKNOWN">;
}
```

**On-Chain Operations:**
- **Claimable Balance Predicates:**
  - Claimant 1: `ESCROW` with `Claimant.predicateBeforeAbsoluteTime(deadlineUnix.toString())`
  - Claimant 2: `buyerPublic` with `Claimant.predicateNot(Claimant.predicateBeforeAbsoluteTime(deadlineUnix.toString()))`
- **`mintAndCreate` (Paystack Confirmed Path):**
  Single atomic transaction (~5s ledger close), signed by `ISSUER` + `signWithPrivy(buyer)`:
  1. `Operation.payment({ source: ISSUER_PUBLIC, destination: buyerPublic, asset: NGN_ASSET, amount: amountNgn })`
  2. `Operation.createClaimableBalance({ source: buyerPublic, asset: NGN_ASSET, amount: amountNgn, claimants: [escrowClaimant, buyerClaimant] })`
- **`release`:** Single atomic tx signed by `ESCROW`: `claimClaimableBalance` → `payment` to `vendorPublicKey`.
- **`refund`:** Signed by `signWithPrivy(buyer)` after `deadlineUnix`: `claimClaimableBalance`.
- **`adminRefund` (before deadline):** Single atomic tx signed by `ESCROW`: `claimClaimableBalance` → `payment` to `buyerPublicKey`.
- **Expired Dispute Rule:** If `status == DISPUTED` and `now > deadline`, `/admin` displays *"Escrow window expired on-chain; buyer can claim refund directly"* and `/o/[token]` enables the buyer's **Claim full refund** button.

---

## 6. Paystack Test-Mode Payment Flow

1. **Order Creation (`POST /api/orders`):**
   - Validates `buyerName`, `buyerPhone`, valid `buyerEmail`, and structured Nigerian delivery address (`street`, `city`, `state`, optional `landmark`).
   - Provisions ephemeral buyer Privy Stellar wallet (`createPrivyStellarAccount()`).
   - Generates 6-digit release code → stores `codeHash` (HMAC-SHA256) + `codeEnc` (AES-256-GCM).
   - Calls Paystack `POST https://api.paystack.co/transaction/initialize` with:
     - `amount`: `Math.round(Number(product.priceNgn) * 100)` (in kobo)
     - `currency`: `"NGN"`
     - `email`: `buyerEmail`
     - `reference`: unique `paystackReference` (e.g., `epl_${orderId}`)
     - `channels`: `["bank_transfer", "card", "ussd"]`
     - `callback_url`: `${APP_URL}/o/${token}?verify=1`
     - `metadata`: `{ orderId, productId, slug }`
   - Saves `paystackReference` and `paystackAuthorizationUrl` on `Order` (`PENDING_PAYMENT`) and redirects buyer to `/o/[token]`.
2. **Buyer Payment Screen (`/o/[token]`):**
   - Renders a unified digital receipt sheet with order summary and a prominent **"Pay ₦X via Paystack"** CTA linking to `paystackAuthorizationUrl`.
3. **Dual Idempotent Confirmation (Webhook + Callback):**
   - **Path 1 — Webhook (`POST /api/webhooks/paystack`):** Verifies `x-paystack-signature` (HMAC-SHA512 using `PAYSTACK_SECRET_KEY`) against the raw request body. On `charge.success`, validates amount (`data.amount === expectedKobo`) and `currency === "NGN"`, then runs `confirmOrderPayment(orderId)`.
   - **Path 2 — Callback Verify (`POST /api/orders/[token]/verify-paystack`):** Triggered automatically when Paystack redirects back to `/o/[token]?verify=1` (makes local dev work without ngrok/CLI and eliminates webhook delay). Calls Paystack `GET /transaction/verify/:reference`, checks `status === "success"` and amount/currency match, then runs `confirmOrderPayment(orderId)`.
   - **Atomic Race Guard inside `confirmOrderPayment(orderId)` (`src/server/orders/confirm.ts`):**
     - Runs `prisma.order.updateMany({ where: { id: orderId, status: "PENDING_PAYMENT" }, data: { status: "PROCESSING_PAYMENT" } })`.
     - Only the winner (`count === 1`) executes `escrow.mintAndCreate(...)` on Stellar.
     - On success → updates `status: "SECURED"`, `claimableBalanceId`, `txCreate`, `deadline`.
     - On Stellar error → resets `status: "PENDING_PAYMENT"` so a retry/webhook redelivery can recover cleanly.

---

## 7. Prisma 7 Data Model & State Machine

Schema lives in [`prisma/schema.prisma`](./prisma/schema.prisma); migration connection string (`DATABASE_URL_UNPOOLED`) is configured in [`prisma.config.ts`](./prisma.config.ts).

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}

enum OrderStatus {
  PENDING_PAYMENT
  PROCESSING_PAYMENT
  SECURED
  SHIPPED
  RELEASED
  REFUNDED
  DISPUTED
}

model Vendor {
  id            String    @id @default(cuid())
  authUserId    String    @unique
  email         String    @unique
  businessName  String
  whatsapp      String?
  instagram     String?
  stellarPublic String    @unique
  privyWalletId String    @unique
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
  products      Product[]
}

model Product {
  id            String   @id @default(cuid())
  slug          String   @unique
  vendorId      String
  vendor        Vendor   @relation(fields: [vendorId], references: [id], onDelete: Cascade)
  name          String
  description   String?
  imageUrl      String?
  priceNgn      Decimal  @db.Decimal(12, 2)
  windowMinutes Int
  active        Boolean  @default(true)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  orders        Order[]

  @@index([vendorId])
}

model Order {
  id                       String      @id @default(cuid())
  token                    String      @unique
  productId                String
  product                  Product     @relation(fields: [productId], references: [id])

  buyerName                String
  buyerPhone               String
  buyerEmail               String?
  buyerAddress             String

  amountNgn                Decimal     @db.Decimal(12, 2)
  status                   OrderStatus @default(PENDING_PAYMENT)
  paystackReference        String?     @unique
  paystackAuthorizationUrl String?
  deadline                 DateTime?
  shippedAt                DateTime?
  disputeReason            String?
  disputedAt               DateTime?
  resolvedAt               DateTime?

  codeHash                 String
  codeEnc                  String
  releaseAttempts          Int         @default(0)

  buyerStellarPublic       String      @unique
  buyerPrivyWalletId       String      @unique
  claimableBalanceId       String?
  txCreate                 String?
  txRelease                String?
  txRefund                 String?

  createdAt                DateTime    @default(now())
  updatedAt                DateTime    @updatedAt

  @@index([productId])
  @@index([status])
}
```

### Order Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT: Checkout submitted (POST /api/orders)
    PENDING_PAYMENT --> PROCESSING_PAYMENT: Atomic claim (Paystack webhook or verify)
    PROCESSING_PAYMENT --> PENDING_PAYMENT: Stellar submission failed (retryable)
    PROCESSING_PAYMENT --> SECURED: Atomic mint + Claimable Balance confirmed

    SECURED --> SHIPPED: Vendor clicks "Mark as shipped"
    SECURED --> RELEASED: Vendor enters valid 6-digit code
    SHIPPED --> RELEASED: Vendor enters valid 6-digit code

    SECURED --> REFUNDED: Deadline passed & Buyer claims refund
    SHIPPED --> REFUNDED: Deadline passed & Buyer claims refund

    SECURED --> DISPUTED: Buyer clicks "Report a problem" (before deadline)
    SHIPPED --> DISPUTED: Buyer clicks "Report a problem" (before deadline)

    DISPUTED --> RELEASED: Admin resolves -> Release to vendor (before deadline)
    DISPUTED --> REFUNDED: Admin resolves -> Refund buyer (before deadline)
    DISPUTED --> REFUNDED: Deadline passed & Buyer claims refund

    RELEASED --> [*]
    REFUNDED --> [*]
```

---

## 8. Routes, APIs & Environment Variables

### Pages
| Route | Auth | Purpose |
| --- | --- | --- |
| `/` | Public | Editorial landing page with studio hero, interactive 3-beat `EscrowFlowDemo`, alternating bands, persistent header & footer |
| `/signup`, `/login` | Public | Neon Auth email + password signup/login |
| `/onboarding` | Neon Auth | Collect business name/WhatsApp/Instagram & provision vendor Privy Stellar wallet |
| `/p/[slug]` | Public | 2-column desktop / stacked mobile product showcase, seller completion rate, OG/Twitter preview tags, and inline zero-signup checkout form |
| `/o/[token]` | Capability URL | Unified digital receipt: Paystack launch, auto-verify on callback, decrypted release code + live countdown, dispute/refund, collapsed chain receipt |
| `/dashboard` | Vendor | Live Horizon NGN balance, DB-aggregated in-escrow total & order counts, recent orders, "Withdraw to bank" coming-soon modal |
| `/dashboard/products` & `/new` | Vendor | Paginated pay links (12/page), Copy link, Share to WhatsApp, new product form (image URL + presets & custom window) |
| `/dashboard/orders` & `/[id]` | Vendor | Server-paginated order queue (18/page, search `?q=`, status `?status=`), buyer shipping details, Mark shipped, segmented 6-digit release code entry, chain receipt |
| `/admin` | Admin | Paginated disputed orders queue (20/page) with equal-weight Refund Buyer / Release to Seller controls + deadline status |
| `/legal/terms`, `/legal/escrow`, `/legal/privacy` | Public | Static Terms of Service, Escrow Agreement and NDPA-aligned Privacy Policy (`src/lib/legal.ts` holds entity details + draft banner flag); linked from the landing footer, checkout CTA and seller signup |
| `not-found.tsx`, `error.tsx`, `loading.tsx` | All | Warm Editorial 404, error recovery boundary, and route-level loading skeletons (`/dashboard`, `/p/[slug]`, `/o/[token]`) |

### API Endpoints
- `GET /api/cron/stellar-balances` *(Vercel Cron, `Bearer $CRON_SECRET`; low-XLM alerts for TREASURY/ISSUER/ESCROW/channels, 503 when low)*
- `GET /api/health` *(public uptime probe: `SELECT 1` on Postgres + Horizon reachability, 3s timeout each; 200 when both pass, 503 otherwise; no business data)*
- `GET/POST /api/auth/[...path]` *(Neon Auth proxy)*
- `POST /api/vendor/onboarding`
- `GET/POST /api/products` *(supports `?page=` & `?limit=`)*
- `PATCH /api/products/[id]` *(toggle active state)*
- `POST /api/orders`
- `POST /api/orders/[token]/access/request-otp` *(cross-device 6-digit email OTP challenge via Resend)*
- `POST /api/orders/[token]/access/verify-otp` *(verifies OTP and sets device-bound buyer cookie)*
- `POST /api/orders/[token]/verify-paystack` *(idempotent callback verification)*
- `POST /api/orders/[token]/refund` *(requires device-bound buyer cookie)*
- `POST /api/orders/[token]/dispute` *(requires device-bound buyer cookie)*
- `POST /api/webhooks/paystack` *(verifies `x-paystack-signature` HMAC-SHA512)*
- `POST /api/vendor/orders/[id]/ship` *(namespaced under `/api/vendor/` to avoid `[token]` vs `[id]` sibling route conflict)*
- `POST /api/vendor/orders/[id]/release`
- `POST /api/admin/orders/[id]/resolve`

### Environment Variables (`.env.example`)
```env
# App URL (used for Paystack callbacks & OG links)
NEXT_PUBLIC_APP_URL="http://localhost:3000"

# Database (Neon Postgres)
# Runtime uses pooled DATABASE_URL; Prisma migrations use unpooled DATABASE_URL_UNPOOLED
DATABASE_URL="postgresql://...-pooler.../neondb?sslmode=require"
DATABASE_URL_UNPOOLED="postgresql://.../neondb?sslmode=require"

# Neon Auth (Managed Better Auth)
NEON_AUTH_BASE_URL="https://<your-neon-auth-url>.neon.tech/neondb/auth"
NEON_AUTH_COOKIE_SECRET="<32+ char random secret>"
NEON_AUTH_JWKS_URL="https://<your-neon-auth-url>.neon.tech/neondb/auth/.well-known/jwks.json"

# Privy (Stellar Test Server Wallets)
PRIVY_APP_ID="<privy-app-id>"
PRIVY_APP_SECRET="<privy-app-secret>"

# Paystack (Test Mode)
PAYSTACK_SECRET_KEY="sk_test_..."
NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY="pk_test_..."

# Structured server logs: debug | info | warn | error (default: info in production, debug otherwise)
LOG_LEVEL="info"

# Release Code Encryption & HMAC (AES-256-GCM, 64 hex chars / 32 bytes)
ENCRYPTION_KEY="<64-char hex (32 bytes)>"

# Stellar network (testnet | mainnet) + optional overrides and channel pool
STELLAR_NETWORK="testnet"
STELLAR_HORIZON_URL=""
STELLAR_NETWORK_PASSPHRASE=""
STELLAR_BASE_FEE=""
STELLAR_TX_TIMEOUT_SECONDS="20"
STELLAR_CHANNEL_SECRETS=""

# Low-XLM alerts (GET /api/cron/stellar-balances)
CRON_SECRET="<random 32+ char string>"
TREASURY_MIN_XLM=""
ISSUER_MIN_XLM=""
ESCROW_MIN_XLM=""
CHANNEL_MIN_XLM=""
ALERT_WEBHOOK_URL=""
ALERT_EMAIL=""

# Stellar Platform Accounts (Testnet: from scripts/bootstrap.ts)
TREASURY_SECRET="S..."
ISSUER_SECRET="S..."
ESCROW_SECRET="S..."

# Admin Arbitration Access
ADMIN_EMAIL="admin@example.com"

# Transactional Email — optional in local dev, one provider required for cross-device buyer OTP in production.
# Gmail SMTP (interim, ~500/day) takes priority over Resend when both are set.
GMAIL_SMTP_USER="you@gmail.com"
GMAIL_SMTP_APP_PASSWORD="xxxx xxxx xxxx xxxx"
RESEND_API_KEY="re_..."
RESEND_FROM_EMAIL="EscrowPay <no-reply@yourdomain.com>"  # must be a Resend-verified domain in production
```

---

## 9. Security & Reliability Guardrails

1. **No User Private Keys in Postgres:** Vendor and buyer Stellar private keys live strictly inside Privy's TEE; our DB only stores `stellarPublic` and `privyWalletId`.
2. **Device-Bound Buyer Order Access:** `POST /api/orders` sets an `HttpOnly`, `SameSite=Lax` HMAC-signed cookie (`src/server/orders/buyer-access.ts`). Opening `/o/[token]` from an unrecognized browser hides buyer PII, release codes, and dispute/refund controls behind a 6-digit Email OTP challenge (`request-otp` / `verify-otp`). Both `POST /api/orders/[token]/dispute` and `POST /api/orders/[token]/refund` enforce the cookie server-side. OTP emails go out via `src/server/email.ts` (Gmail SMTP App Password first, then Resend); with Resend, production requires `RESEND_FROM_EMAIL` on a verified custom domain (the `onboarding@resend.dev` sandbox sender is rejected). Production never falls back to console OTPs.
3. **Verified Paystack Events Only:** `/api/webhooks/paystack` verifies `x-paystack-signature` using `crypto.timingSafeEqual` against the raw request body, and both webhook + callback verify exact `amount` (in kobo) and `currency === "NGN"` before minting/escrowing.
4. **Race-Safe Idempotency:** `PENDING_PAYMENT -> PROCESSING_PAYMENT` atomic conditional update prevents simultaneous Paystack webhook + redirect callback from double-minting or creating duplicate Claimable Balances.
5. **Release Code Protection:** Verified with `HMAC-SHA256` + `crypto.timingSafeEqual`, locked after 5 failed vendor attempts (`releaseAttempts >= 5`), while `codeEnc` lets the buyer reliably view their code across mobile browser reloads.
6. **Clean Production Path:** Swapping from test to live requires switching Paystack keys, adding a licensed NGN/cNGN Stellar anchor or pre-funded float for real on-ramp/off-ramp (see [`production-notes.md`](./production-notes.md)), and optionally replacing `ClaimableBalanceEscrow` with a Soroban contract behind `EscrowService`.
7. **Observability:** `src/server/log.ts` emits one JSON line per event and redacts PII/secret-looking keys (email, phone, code, token, address…). `src/instrumentation.ts` `onRequestError` logs every uncaught server error the same way with `/o/[token]` capability tokens stripped. Alerting is done on Vercel logs (or a log drain) filtering `"level":"error"`, plus an uptime monitor on `GET /api/health`. No third-party error tracker.
8. **Automated Tests:** `npm test` (Vitest, `tests/`) exercises route handlers against an in-memory Prisma fake with mocked escrow/Privy/Paystack/Neon Auth: webhook signature + amount checks and idempotency, webhook/callback race, escrow failure rollback, release-code attempts and 5-attempt lock, disputes, post-deadline refunds, checkout, the buyer OTP flow and `/api/health`. `npm run test:e2e` (Playwright, `e2e/`) boots `next start` offline for public pages and health; with `E2E_BASE_URL` + `E2E_PRODUCT_SLUG` it also runs a real Paystack test-mode checkout. `.github/workflows/ci.yml` runs lint, types, unit, build and E2E on every PR.
