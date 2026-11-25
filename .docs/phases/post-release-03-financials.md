# Phase 3 — Financials, wallets and cash contributions

Status: implemented and verified locally on 20 November 2026. Production unchanged.

P3-D01: Company-wallet movement and contribution eligibility are independent. Only personal expenses can request 4× recognition. Deposits, founder funding, loans, company-paid expenses and transfers never automatically earn credits. Admins post wallet movements; active venture founders see their own venture finances and record personal expenses. Another active founder verifies a claim; operational role titles grant no financial authority.

P3-D02: Use immutable signed wallet transactions and append-only signed cash credit entries. Reversals are linked compensating records. Full reimbursement cancels an approved personal-expense credit; reversal restores it. Partial reimbursement and loan-to-equity conversion remain unsupported rather than silently assigning an unapproved policy. Transfers post two balanced records atomically. Claims require receipt evidence and a unique venture economic reference; duplicate active receipts/references are rejected. A single independent approval is the explicit Phase 3 review rule, separate from unanimous equity amendments.

P3-D03: Reuse the shared project-style modal, readable typography and workspace composition. Live Figma access was denied by the connected service; implementation uses current app patterns, not an invented redesign.

P3-D06: Use the supplied Wallet screenshot for the Financials layout and controls, with Prometheus's warm workspace palette.
Keep Geist typography, balance colors and compact icon actions local to the Financials page and its dialogs.
Keep claim and reversal status visible in the ledger and place the supporting audit metadata under each row's Details disclosure.
The existing financial permissions, action dialogs and audit records continue to govern the workflow.
The focused Chrome journey passed with keyboard access to row details, payment-method filtering, wallet editing, claim review, reimbursement and the 390px viewport check.


P3-D04: The isolated local Supabase stack initially excluded storage-api, so the real receipt journey failed with storage service unavailable. The transaction correctly remained unsaved. Enabling a storage-api container on the same isolated network/database with the existing local auth configuration restored private uploads and signed downloads; no code fallback to public receipts or evidence-free claims was introduced.

## Delivered

Financials is a primary lazy-loaded destination with arbitrary venture selection, six sections, shared project-style modal editors and the readable workspace typography. Existing ventures start at zero; no fictitious funds or credits were seeded. Company movements, founder loans/full repayments, company and personal expenses, full reimbursements, atomic transfers, private receipts, independent claim decisions, audit records and signed credit reversals are persisted. Cash-review and decision notifications link back to the correct venture account. Request UUIDs make posting retries idempotent; exact input changes cannot reuse the same request. Full settlement is explicit in the UI. Corrections use reversal plus a replacement transaction.

## Verification and exit

- Prisma generated/validated; both new migrations applied to isolated local Supabase.
- Project doctor passed; lint passed with the existing ProjectChatPanel hook-dependency warning.
- TypeScript app/server/node checks and web/API production builds passed; existing bundle-size advisory remains.
- Existing non-database Node suite: 329 passed; existing React suite: 184 passed. Four new Financials component tests and a finance notification-context unit test passed separately.
- Focused database regression: 24 passed across financials (11), verified work (5), and ventures (8). Finance reran after the duplicate-receipt/idempotency hardening and passed.
- Three focused Chromium journeys passed: financial receipts/independent approval/full reimbursement, venture administration, and verified work. Receipt download was fetched using its signed URL; mobile page width and modal behavior checked at 390px. Desktop/mobile screenshots inspected.
- No live Figma comparison or Firefox/WebKit run; connected Figma access was denied. Production banking and legal share issuance remain outside the product flow.

Phase 3 acceptance is satisfied for the documented local scope. Remaining deliberate limits: full settlement only, no unavailable-reviewer exception, no recognition before venture admission without an approved historical policy, no automatic loan-to-equity conversion, and no automatic receipt orphan cleanup. The next phase is Phase 4: dynamic ownership calculations and venture dashboards from approved time and cash credits.

P3-D05. The Beyond Ink wallet reference separates Cash and GCash, filters categorized entries by payment method, and records balance changes. DX groups the existing signed venture ledger by payment method. Existing entries retain their totals under Unassigned until classified. A balance correction posts the difference and preserves a change record. Ordinary entries support admin edits with revision checks and audit snapshots. Transfers, claims and settlements continue to use linked reversals for corrections.
