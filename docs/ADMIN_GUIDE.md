# Admin & Manager Guide

## 1. Initial Setup

1. Open the app URL in a browser. On a fresh installation, the **Initial Shop Setup** screen appears automatically.
2. Enter your Organisation Name, First Shop Name, Business Type, Currency, and Owner credentials (email + password, minimum 8 characters).
3. Once created, initial setup is permanently locked (`409 Conflict`).

## 2. White-Label Shop Settings

Navigate to **Settings** to customize each shop independently:

- **Branding:** Brand Display Name, Business Type, Primary Colour (hex or presets—updates live across the UI), Logo URL, Address, and Phone.
- **Currency & Tax:** Select Currency, Tax Calculation Mode (`Exclusive` or `Inclusive`), Default Tax Rate (%), and toggle per-product tax rate overrides.
- **Inventory & Offline Policy:** Default Low-Stock Threshold, `Allow Overselling` toggle (flags negative stock for review), Receipt Header/Footer text, and Offline Cashier Session Window (1–720 hours).

## 3. Staff, Roles & Manager PIN Overrides

Navigate to **Staff**:

- **Owner:** Full access across all shops in the organisation; can add new shops and create Managers.
- **Manager:** Manages products, stock, refunds, reports, cashiers, devices, and settings for their assigned shop. Set an optional 4–6 digit PIN on a Manager account so they can authorize cashier refunds via **Manager PIN Override** at the counter.
- **Cashier:** Counter selling, read-only catalogue, own shift drawer, and sync status. Signs in with a 4–6 digit PIN on a registered device.
- Accounts are deactivated (never hard-deleted) to preserve full history. Repeated failed logins (5 attempts) trigger a 15-minute lockout.

## 4. Registering Counter Devices

On each phone or tablet used at the counter:

1. Sign in as Owner or Manager.
2. Open **Devices** → **Register This Device**, enter a name (e.g., `Counter Tablet 1`) and short code (e.g., `D1`, used on receipt numbers like `D1-1217-0001`).
3. Registration caches salted PBKDF2-SHA256 cashier PIN hashes locally (never plain-text PINs) so cashiers can unlock offline.
4. If a device is lost or stolen, click **Revoke** from any manager browser to immediately invalidate its PIN login and refresh tokens.

## 5. Catalogue, Stock Ledger & Transfers

- **Catalogue:** Add products manually, import via CSV (with row-by-row validation preview), export CSV, or seed 40 demo products on an empty shop.
- **Stock:** Never overwrites quantities—use **Receive Stock** (deliveries), **Adjust Stock** (reason required), and **Stocktake** (records variances automatically).
- **Review Queue:** If two offline devices oversell the last units of a product, both sales are kept and the product is flagged `NEGATIVE STOCK` in **Stock → Review Queue**. Restock or adjust, then mark resolved with a note.
- **Transfers (Multi-Shop):** Dispatch stock from one shop (`in_transit`), then click **Receive** at the destination shop to record the linked `in` movement.

## 6. Reports, Dashboard & Quarantine

- **Dashboard:** Shows Today vs Yesterday net sales (click any card to drill down to exact sales and refunds), top products, low-stock alerts, and open negative-stock reviews.
- **Reports:** Filter by date range and cashier; export as **CSV** or **Print / PDF**. Watch the **Unsynced Devices Notice** banner if a counter tablet has been offline.
- **Sync → Quarantine Queue:** Review any offline sales rejected by server validation (e.g. price/total mismatch or unauthorized discount).
