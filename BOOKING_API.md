# DateNexa booking and wallet API

All endpoints use the existing signed `dateNexa_session` cookie. Admin endpoints use the existing `requireAdmin` guard. Finance mutations require an `Idempotency-Key` and are rate limited.

## Account and partner

- `POST /api/auth/register` accepts `accountType: "client" | "partner"`. The account type is separate from `datingRole` and system `role`. Partner mode and its profile are active immediately; email OTP verification remains required.
- `GET /api/partners/directory` lists active partner profiles that have at least one active service. Admin approval is not required to become a partner.
- `GET /api/partners/me`, `PUT /api/partners/me` are partner-only. Service prices are integer paisa and controlled by the partner; bookings copy an immutable service snapshot.
- `GET /api/admin/partners/applications`, `PATCH /api/admin/partners/:profileId/review` use the existing Admin session. Approve/reject/suspend actions require an audit reason; unverified applicants cannot be approved.

## Bookings

- `POST /api/bookings` is client-only; body: `{ partnerId, serviceId, scheduledAt }`. The server reads the approved profile and service price. It does not accept a booking amount.
- `GET /api/bookings/client` and `GET /api/bookings/partner` return only the signed-in account's records.
- `PATCH /api/bookings/:bookingId/respond` is partner-only; body: `{ action: "accept" | "reject" }`.
- `POST /api/bookings/:bookingId/pay` returns `503` until an approved provider adapter can place a real hold.
- Completion confirmation requires a booking in a provider-confirmed paid state. Disputes freeze booking workflow. Provider payment is currently disabled, so neither completion nor release can reach a payable state.

## Wallet and manual top-ups

- `GET /api/wallet` is client-only and returns integer-paisa `availablePaisa`, `heldPaisa`, `refundCreditPaisa`, ledger entries, and top-up history.
- `GET /api/wallet/instructions?method=bkash|nagad` returns the receiving number. Both methods default to DateNexa's supplied number `01810456068`; `BKASH_RECEIVING_NUMBER` and `NAGAD_RECEIVING_NUMBER` can override it per environment.
- `POST /api/wallet/topups` is client-only, requires `Idempotency-Key`, and is available only for a partner-accepted booking. Body: `{ bookingId, method, transactionReference, senderNumber }`. The server derives amount and booking reference from the accepted booking snapshot; it does not accept a client amount. A request records evidence and starts in `pending`.
- `GET /api/admin/topups?status=pending` and `PATCH /api/admin/topups/:topUpId/review` are Admin-only. Approval requires `verifiedExternally: true`, an external verification reference, an audit reason, and an idempotency key. Top-up status, wallet credit, immutable-source ledger entry, and audit entry commit in one MongoDB transaction. Duplicate source references/keys are rejected.

Top-up confirmation is a manual external review, not escrow. Admin approval credits the user's available wallet and records the booking reference, but it does not pay or confirm the booking. Wallet funds cannot currently be used for bookings or withdrawn. A MongoDB replica set or sharded cluster is required; transaction failures do not create requests or credit balances.

## Existing Admin finance APIs

`/api/admin/payments`, `/api/admin/payments/overview`, `/api/admin/payments/:paymentId/action`, `/api/admin/withdrawals`, `/api/admin/withdrawals/:withdrawalId/action`, `/api/admin/payment-audit`, and fixed commission settings are available behind existing Admin authentication. Custody and settlement actions return `503`; `PAYMENT_PROVIDER` cannot enable a provider implementation by itself.

## Local setup

1. Install each repository's dependencies with `npm ci` in `backend`, `frontend`, and `dashbord`.
2. Configure the backend variables from `backend/.env.example`, especially a MongoDB URI with transaction support, `SESSION_SECRET` (at least 32 characters), and mail configuration for OTP. The bKash/Nagad receiver defaults to `01810456068`; override with `BKASH_RECEIVING_NUMBER` or `NAGAD_RECEIVING_NUMBER` if the accounts differ.
3. Set matching `SESSION_SECRET`, `API_URL`, and `NEXT_PUBLIC_API_URL` in the frontend's local environment. Set `VITE_API_URL` in the admin dashboard environment. Keep all secrets out of `NEXT_PUBLIC_*` and Vite variables.
4. Keep `PAYMENT_PROVIDER=disabled`; no provider credentials or production custody implementation are included.
5. Start the backend with `npm --prefix backend start`, the website with `npm --prefix frontend run dev`, and the Admin dashboard with `npm --prefix dashbord run dev`.

## Admin, client, and partner instructions

- Admins continue to sign in through the existing dashboard. Use **Partner applications** to approve/reject verified applications with a reason, and **Wallet top-ups** to verify the real transfer before crediting. The transaction reference and audit reason are retained.
- Clients select their account type at signup, verify using existing OTP, visit `/dashboard` to browse approved services, submit booking requests, and request wallet top-ups. A top-up remains pending until Admin review. Booking payment cannot proceed while provider custody is disabled.
- Partners select Partner at signup, complete OTP, edit their profile/services at `/dashboard`, and wait for Admin approval. Approved partners can accept/reject booking requests. Pricing is entered in BDT in the UI and stored as integer paisa by the backend.

## Deployment requirements

- Use a MongoDB replica set or sharded cluster and verify transaction support before accepting top-up requests.
- Deploy backend, frontend, and Admin dashboard over HTTPS. Set `NODE_ENV=production`, separate allowed `FRONTEND_URL` and `DASHBOARD_URL`, and use a strong shared session secret for backend and frontend.
- Install locked dependencies with `npm ci`; build the website and Admin dashboard with `npm run build`. Run the backend with `npm start` behind a TLS-terminating reverse proxy configured with the correct `TRUST_PROXY_HOPS`.
- Keep payment credentials server-side. Do not enable real booking payment until an approved provider account, official API/webhook implementation, signature validation, and marketplace custody/settlement capability have been tested.
