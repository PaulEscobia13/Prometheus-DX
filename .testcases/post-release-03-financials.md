# Phase 3 acceptance — Financials

- [x] Separate venture balances; exact PHP decimal arithmetic.
- [x] Admin company posting; founder-only account access and own personal expenses; outsider denial.
- [x] Deposits/funding/loans/company expenses produce no automatic credits.
- [x] Personal 10,000 expense leaves wallet unchanged; independent approval issues 40,000 credits once.
- [x] Self-review, non-founder admin approval, concurrent duplicate review blocked.
- [x] Duplicate references/receipts and cross-venture evidence rejected.
- [x] Private PDF/PNG/JPEG upload, 5 MB limit, signed receipt retrieval; invalid magic bytes rejected.
- [x] Full reimbursement cancels approved cash credits; reversal restores them; linked sources cannot reverse prematurely.
- [x] Atomic transfers and reversals; insufficient balance rolls back both sides.
- [x] Full loan repayment; repeated settlement blocked; no loan equity conversion.
- [x] Archived accounts read-only; removed reviewers and historical-before-admission recognition blocked.
- [x] Idempotent posting retries; competing withdrawals cannot overdraw.
- [x] Review notifications and decision notices recorded.
- [x] Component empty/error/archived/modal states; persisted browser workflow and mobile overflow checks.
- [x] Existing venture membership and verified-work browser regression.

Evidence: financials.integration.test.ts, FinancialsPage.test.tsx, financials.spec.ts plus existing venture and verified-work journeys. No live Figma comparison because integration denied file access. All financial records are internal accounting; no bank integration or legal share issuance.
