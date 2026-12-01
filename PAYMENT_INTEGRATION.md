# DateNexa payment management foundation

The admin dashboard includes database-backed payment/withdrawal views, paginated search, payment review actions, fixed 10% commission, partner application review, and an admin audit trail. It does not create example transactions.

## What is not live yet

Partner/client account separation, pending partner applications, partner approval, partner service profiles, approved partner discovery, booking requests/responses, client wallet balances, and manual top-up requests are implemented. Admin top-up approval manually credits the actual verified amount in integer paisa and writes an immutable ledger entry in one MongoDB transaction. Partners can request a manual payout from an existing available wallet balance; the requested amount is reserved, rejected requests return it, and an Admin can record a payout only after sending it externally. Booking-earned partner income is still unavailable because live booking payment and settlement require an approved provider. Booking requests snapshot a service's server-owned integer-paisa price, but payment is hard-disabled. No API marks a booking paid, held, or releasable until an approved provider adapter exists. No public API endpoint accepts a client-supplied booking amount.

The provider adapter in `services/paymentProviderAdapter.js` intentionally throws a pending-integration error and is reported unconfigured. Admin verification may record a manually checked transaction reference, but hold and settlement actions always return 503. Do not treat a `Payment.status` value as proof that money was held or moved.

## Current records and controls

- `Payment` stores booking reference, payer/partner references, BDT amount, provider identifiers, proof URL, workflow status, calculation snapshots, and review data.
- `Withdrawal` stores a protected-by-admin-access payout destination and a manual payout reference. Partner requests reserve available wallet balance; rejection releases it. Marking a request paid requires admin confirmation and the real transfer reference, and records an already-sent external transfer.
- `Wallet` stores available, held, and refund-credit integer-paisa totals. `TopUpRequest` de-duplicates client idempotency keys and method/reference pairs. `WalletLedger` is append-only by API convention with unique source references; approval, balance increment, ledger insert, and audit log are a single required MongoDB transaction. bKash/Nagad top-ups can be reviewed using sender number and transaction ID; Bank/Other methods require an HTTPS proof URL.
- `CommissionSettings` defaults to and enforces 10% commission, 0% additional fee/tax, and 90% partner share. The legacy payment schema stores decimal currency amounts; new booking prices are snapshotted in integer paisa. Existing payment snapshots are not recalculated.
- `PaymentAuditLog` records admin changes and idempotency keys. Payment and withdrawal status changes use optimistic concurrency and compare allowed prior states.
- Every finance API is behind the existing signed admin session and `requireAdmin`; mutation endpoints have rate limits.

## Provider integration needed for production

The bKash and Nagad receiving number defaults to the number supplied by the owner and can be overridden with `BKASH_RECEIVING_NUMBER` and `NAGAD_RECEIVING_NUMBER`. This only controls manual top-up instructions. Keep `PAYMENT_PROVIDER=disabled`; no value of this variable enables payment actions. Before live booking flows, select an approved marketplace provider, implement its official API and webhook signature verification in the adapter, confirm actual custody/settlement capability, and add transaction-backed booking hold, release, refund, and payout flows. Keep credentials server-side and deploy MongoDB as a replica set or sharded cluster for transactions. Until then, booking pay, hold, and release operations remain disabled. Top-up approval also fails safely unless MongoDB transactions are supported.
