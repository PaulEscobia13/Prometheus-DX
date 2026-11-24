# Post-release Phase 2 — GHRR and verified work

Status is implemented and verified locally.

P2-D01 reuses WorkSession for attendance and venture/project attribution.
GHRR rates are append-only effective-dated records using decimal compensation amounts.
Each verification version freezes reviewers, rate, and decisions.
Credits are unique per approved verification, and a correction supersedes previous verification with an auditable reversal.

P2-D02 uses all other active founders as the initial unanimous reviewer policy.
The contributor cannot review personal work.
A missing reviewer or rate blocks final credit approval and remains visible.
Future founder admissions affect subsequent sessions.
The local Parkey reviewer pair is Paul and Philip.

P2-D03 uses the normal GHRR formula with editable compensation, multiplier, and annual hours.
The hourly rate is fixed to the rate effective at Time In.
Admin changes are effective-dated and do not overwrite existing rates or approved credits.

## Verification progress and limitations

P2-D04 stores the reviewer context at Time In so edits to founder roles during a running shift cannot silently change the quorum.
Requests after an audited correction record a new review version.
Missing independent reviewers require founder membership configuration and a new audited review version.
An unavailable reviewer remains required until a separately approved exception policy exists.

P2-D05 the existing 16-hour operational threshold remains an acknowledgement/correction safeguard.
Continuing the session preserves its original Time In and all actual duration.
The idle reminder scheduler includes acknowledged extended sessions.

The local browser journey configures GHRR, selects a venture before Time In, completes a 12-hour shift with a summary, prompts the reviewer on login, approves work, and confirms issued credits.
Database integration checks exact GHRR, no self-approval, concurrent decisions, one credit per verification, 17-hour shifts, reversal on correction, clarification, rejection, and missing rates.
Mobile GHRR and review screens were visually checked at 390 px.
Future cash transactions and automatic equity recalculation are subsequent phases.


## Exit verification

The full pnpm verify gate passed with 329 unit/service tests and 184 component tests.
Its database-gated tests were skipped in that command and tested separately.
The focused database run passed 27 work-session and Team tests, including four Phase 2 persistence scenarios.
Three focused Chromium journeys passed for Schedule attendance, venture administration, and GHRR plus automatic review and credits.
The production build passed.
The existing ProjectChatPanel hook-dependency lint warning and bundle-size advisory remain.
Reviewer exceptions and later financial and ownership-calculation phases remain outside this phase.

## Venture editor modals

Venture member assignment, equity proposals, GHRR configuration, financial policy editing, and project linking now open as modal editors over their current subpages.
The background heading and navigation remain visible.
Editors close after successful member, equity, GHRR, and financial saves.
Escape, close controls, focus restoration, mobile sizing, and existing save workflows were checked in Chrome.

## Named GHRR roles and consistent dialogs

A member may hold several named role rates within a venture. The configuration form requests the role name and compensation assumptions; new rates start when saved, without a date input. Existing rates retain the General role. Starting work selects one applicable role rate, which is captured for verification and credit valuation. Multiple roles do not multiply the hours of one shift.

Venture editors reuse ProjectDialog and the Add Project modal styles for the shell, typography, fields, and actions. Focus trapping, Escape, backdrop dismissal, and pending-save protection remain shared.

Validation: focused venture and verified-work browser journeys passed; role-rate database scenarios cover explicit selection, member ownership, and captured valuation.

## Quick Time In venture choice (20 November 2026)

Time In now asks “Which venture?” with directly clickable venture cards. A click starts attendance immediately with projectId null and the sole applicable GHRR rate (or no rate, preserving the existing missing-rate review workflow). Only ventures with multiple role rates require a second explicit role-button choice. No venture/project dropdowns or extra Start confirmation remain. Existing review/defer checks, backend validation and audited corrections are unchanged.

Schedule configuration assigns a venture and optional role to each recurring block. GHRR uses the matching weekly minutes multiplied by 52. Unassigned blocks are excluded. After editing planned hours, save a new GHRR rate to apply them to subsequent shifts.
