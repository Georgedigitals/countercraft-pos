# CounterCraft — White-Label Offline-First POS & Inventory System

A production-grade, white-label, offline-first Point of Sale (POS) and Inventory system for small retail shops. Built for reliability on unreliable connections, strict data safety, and multi-device / multi-shop operation.

## Non-Negotiable Architecture Principles

1. **Offline First:** Cashiers can sign in (via salted hashed PINs on a registered device), search products, complete sales, print receipts, and record refunds with zero internet connection.
2. **Local Write Before Success:** Every sale commits to IndexedDB (`sales`, `stockMovements`, `outbox`, `meta`) in one atomic Dexie transaction before the UI clears the cart or shows the receipt.
3. **Idempotent Sync:** Every record carries a client-generated UUID. Replaying any sync request never duplicates sales or double-deducts stock. Tampered or unauthorized offline sales are quarantined for manager review.
4. **Integer Money Only:** All monetary values are stored and calculated as integers in the smallest currency unit (minor units) with BigInt half-up tax rounding. Never floats.
5. **Append-Only Stock Ledger:** Current stock is always `SUM(stock_movements.quantity_delta)`. Stock numbers are never overwritten directly.
6. **No Hard Deletes:** Records use `status` fields (`active` / `inactive` / `revoked`) and an append-only audit trail.
7. **Server Authority:** Permissions, totals, and tax snapshots are enforced server-side.
8. **White-Label Ready:** Brand name, business type, primary colour, logo, currency (USD, EUR, GBP, NGN, KES, GHS, ZAR, CAD, AUD, JPY), tax rules (inclusive/exclusive + per-product overrides), receipt header/footer, and offline session duration are configurable per shop in Settings.

---

## Monorepo Structure

- `packages/shared` — Shared TypeScript types, integer money & tax math, RBAC permission matrix, stock/CSV utilities, and Zod schemas.
- `apps/server` — Fastify + TypeScript + Drizzle ORM (PostgreSQL) + Helmet/CORS/Rate-Limit + SSE real-time events.
- `apps/web` — React + TypeScript + Vite PWA (Workbox service worker) + Dexie/IndexedDB + Design System & living style guide (`/style-guide`).
- `deploy/` & `scripts/` — Production Caddyfile (automatic TLS) and PostgreSQL backup/restore scripts.
- `docs/` — [Admin Guide](docs/ADMIN_GUIDE.md), [Cashier Quick-Start](docs/CASHIER_QUICK_START.md), and [Operations Runbook](docs/RUNBOOK.md).

---

## Local Development

```bash
npm install
cp .env.example .env

# Terminal 1 — API Server (http://localhost:3001)
npm run dev:server

# Terminal 2 — Web PWA (http://localhost:5173)
npm run dev:web
```

### Verification Commands

```bash
npm run build      # Typecheck + build shared, server, and production PWA bundle
npm run lint       # ESLint across all workspaces
npm run format     # Prettier formatting
npm test           # Vitest unit, RBAC, ledger, sync, chaos, performance, and tenant isolation tests
```

---

## Known Limitations (Honest Scope Notes)

1. **External Card & Mobile Money Terminals:** Card and mobile money payments are recorded as external payments with a reference number. Integrated card-terminal SDKs and fiscal/tax-authority e-invoicing integrations are separate projects.
2. **Browser Offline Storage Risk:** Offline sales live in the device browser's IndexedDB. Although the app requests `navigator.storage.persist()` and warns on low storage, manually clearing browser site data or losing a device before syncing will lose unsynced sales.
3. **Hardware Printing & Scanning:** Thermal 58mm/80mm layouts use `@media print` CSS and ESC/POS-friendly text output; camera barcode scanning uses the browser `BarcodeDetector` API (with USB/Bluetooth keyboard-wedge scanner support and manual fallback). Always test on the client's actual phones, tablets, and receipt printers before go-live.
4. **Offline Reporting:** Reports and Dashboard metrics are computed from server data and display a clear warning banner when registered devices have not synced recently.
