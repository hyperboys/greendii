# GreenDii Accounting UI

Separate Next.js frontend for Accounting. It uses the existing GreenDii API, database, users, and authentication tokens.

## Frontend stack

The shared toolchain versions match the existing `ui/package-lock.json`:

| Package | Version |
| --- | --- |
| Next.js / eslint-config-next | 14.2.35 |
| React / React DOM | 18.3.1 |
| Tailwind CSS | 3.4.19 |
| TypeScript | 5.9.3 |
| Lucide React | 0.460.0 |
| ESLint | 8.57.1 |

Shared direct dependencies are pinned to the Sales UI's locked versions so
independent installs stay aligned. Accounting keeps its Fetch client and React
Context; unused Sales-only libraries are not installed.

Next.js configuration uses `next.config.mjs`. Development output is `.next-dev`,
separate from the production `.next` output, matching the Sales UI's approach.
Tailwind 3 uses `tailwind.config.ts` and the Tailwind/PostCSS/autoprefixer plugins.
The theme retains Accounting's existing dimensions and control typography.

## Data loading

The browser API client shares identical default GET requests only while they are
in flight, scoped to the endpoint (including query parameters) and authentication
headers. Responses are not cached after completion; later navigation or refresh
fetches fresh data. Custom requests (including abort signals) remain independent.
Writes are never shared and clear pending read entries on start and completion,
including failures, so reloads do not join reads started before a save.

Billing note and receipt voucher forms load the document and customer choices
concurrently. View/list pages do not load these form-only choices, and failed or
cancelled loads do not apply partially loaded document data.

Customer branch dropdowns in SO, Invoice, billing note and receipt voucher forms
show `branch code - address` in their searchable options and only the branch code
after selection. The address uses the branch's billing address, then shared or
first available address; missing addresses show `-`. Existing document snapshots
and address/contact autofill behavior are preserved.

Dynamic dropdowns show newly created records first (creation time descending,
then ID for ties). Document references show document numbers descending instead
of document/payment dates, with ordering applied before server result limits.
This covers AR/AP references, inventory lookups, units, sales, users, roles and
GL accounts. Placeholder/clear choices stay first; fixed choices such as status,
VAT and payment methods, and nested branch/address order, remain unchanged.

## Date entry

### Document viewing and printing

Dates on printed documents and browser-saved PDFs use Buddhist years in
`dd/mm/yyyy` format (for example, `11/11/2569`), including reference, due,
payment and printed approval dates. Screen cards, entry forms
and stored/API dates remain unchanged (Gregorian years).

### Document numbers

New Accounting document numbers use the last two digits of the Buddhist year
and the month in Bangkok time, matching IV (for example, December 2026 is
`6912`). This applies to SO, IV, BI, CN, RV, PO, PS, GR, PV, CQ, IS, SR, OB, TR
and SB, including their long-form API document types. Prefixes, separators,
sequence widths and PS round suffixes are unchanged. Preview and issuance use
the same format and monthly counter; the Buddhist-year counter starts at 1
when no counter exists for that period. Previously issued numbers and document
references are not rewritten. Sales commission request numbers (CR) are unchanged.

AR, AP and inventory document views use read-only information cards, scrollable
item tables and saved totals instead of mounting printable stationery or disabled
entry forms. This includes SO, Invoice, BI, RV, CN, PO, PS, PV, CQ, supplier bills,
GR, IS, SR, opening balances and transfer details. Existing create/edit forms,
permissions, approval/payment/stock actions and print eligibility are unchanged.
History and stock movements expand on demand; attachment links remain accessible
and upload controls can be expanded when permitted.

Printable templates and company print settings load on the print action only
(documents without print support do not gain it). Printing waits for layout
readiness, local fonts and document images, reports preparation errors, and
removes the temporary print content afterwards. Invoice remains data-only for
preprinted stationery. Screen content is excluded from print pagination.

### Credit note source details

When creating a credit note, selecting an Invoice loads its original item details
and copies descriptions, product codes, quantities and units into editable credit
lines. Original prices/amounts remain visible in a read-only source table; credit
prices start at zero and must be entered explicitly to avoid crediting the entire
Invoice unintentionally. Switching Invoice replaces the copied lines; loading an
existing credit-note draft or refreshing its source does not overwrite saved edits.

### Purchase Order layout

The view page is read-only: supplier and delivery information appear in cards,
items in a scrollable table, and saved totals in a separate summary. Status,
edit/approval actions and printing appear above the information. File uploads
and history expand on demand; data-entry controls appear only on create/edit.
Editing remains available through the existing edit permission and
Draft/Returned status checks. The print template,
company print settings and document images load only when Print / Save PDF is
selected. Approval actions, attachments and history remain on the view page.

PO previews and A4 printouts provide at least 18 item rows without horizontal
rules between items or blank rows. The item area expands to keep totals, terms
and signatures near the bottom of the page, with 16mm of spare space inside
the print area to avoid pushing the footer onto a new page. Longer orders retain every item
and may continue onto additional pages. Blank rows shrink in print so they do
not push signatures to another page. Print on A4 at 100% scale with browser
headers and footers disabled.

### Invoice preprinted layout

Confirmed new-lifecycle Invoices can be edited with the existing `ar.create`
permission only when no non-cancelled BI, RV or CN references them. Cancelled
references do not block editing. The detail/edit pages respect this eligibility,
and saves recheck it under the Invoice row lock with the latest `updatedAt`.
Saving preserves the number, confirmed status and confirmation date, recalculates
totals and outstanding debt, and records the before/after audit history atomically.
Confirmed totals must remain positive; inconsistent outstanding balances block
editing for reconciliation. Legacy, pending, rejected and cancelled Invoices
remain read-only. Source SO data is not changed.

Invoice prints data only on A4, with coordinates aligned to the supplied
`20261109160056176.pdf` reference. Customer details start at 27.5mm from the
left and 22.5mm from the top; document details start at 153mm from the left
and 22.5mm from the top.
Customer branch is separate from the name, beside the tax ID. Item rows start
at 68.5mm with separate code, description, quantity, unit, price, discount and
amount columns. Zero line discounts are blank. The invoice-level discount label
is centered in the preprinted Discount column, with its value in Amount.
Invoice item rows reserve 18 px per wrapped line plus 6 px per row, so a
single-line row is 6.35 mm tall at actual size. Descriptions continue onto
additional pages without repeating quantities or amounts.
The discount, totals, VAT rate and Thai amount text appear only on the final page
and sit 4 mm higher than the original reference coordinates to clear the printed borders.

Print at 100% scale with browser headers/footers disabled and no additional
margins. No stationery background, borders, titles or signatures are added.
Dates use Buddhist years, matching other printed documents. Approval rules and
saved amounts are unchanged. Normal print text starts at 8.5 pt, and the page
counter uses 10 pt. Pagination space is retained, and overflow fitting stops
at 8 pt; text that still cannot fit blocks printing rather than being clipped.

### Printed document fonts

Accounting uses the same local font assets as Sale: Cordia New regular/bold
for document/report text, Century Gothic for the English font variable,
Broadway for the display variable and Brush Script MT for approval signatures.
These assets are served from `public/fonts` and do not depend on fonts installed on
the user's computer. Invoice alone prefers **MS Sans Serif** in the print preview,
printed output and line description preview. If the browser cannot use it, it tries
**Microsoft Sans Serif**, then the shared Accounting document font stack. Neither
Windows font is bundled, so the actual font can vary by device and browser.
the normal Accounting screen UI retains Public Sans/Noto Sans Thai.
Other document font sizes and all page dimensions are unchanged; Invoice coordinates follow the
reference described above. Recalibrate on the actual printer at 100% scale after changing fonts;
Invoice remains data-only, without added signatures or form labels.

Editable dates across AR, AP and Stock use the shared calendar picker. Focus the
date field or use its calendar button to select a day, navigate months, choose
today or clear the value. Dates still display as `dd/mm/yyyy` with Gregorian years
and are sent to the API as `yyyy-mm-dd`. Manual entry remains supported with
calendar-date validation. Disabled/read-only dates cannot be changed.

## Navigation

The header's current accounting period follows the current calendar month in
`Asia/Bangkok`, displayed as a Thai month and Buddhist year. It refreshes every
minute and when the window regains focus. This label does not control posting
periods or accounting period closing.

### Accounting multistep approval staging (not enabled)

`/settings/approvals` lets **admin only** prepare disabled ordered role/user
chains for PO, GR, IS, SR, PV, opening balances, Invoice, BI, RV and CN.
Contractor payments (PS) have their own approval flow in Sale.
Roles reference Accounting role IDs, not Sale role names. New `ar.approve`
permission is additive; it does not change legacy AR `ar.create` confirmation.

**The feature remains staged and cannot be enabled before real-database UAT.** A server-side
`ROLLOUT_READY = false` guard rejects enabling with HTTP 409, and rejects a new
submit if someone manually enables a configuration in the database. No
environment flag bypass exists.

Implemented staging: revisioned/audited configuration, shared cycle/actor
snapshot engine, Accounting document approval adapters with
final-only posting, and eligible inbox/review pages at `/approvals`. Existing
document details now link to the current eligible review step and show cycle
history. Original detail controls are chain-aware and original print layouts
display immutable actual approver signatures; Invoice remains data-only.
The inbox supports standard opt-in pagination without the old
500-document truncation. Review
pages show preserved actor history and actual signature snapshots. A referenced
profile image is retained under its original immutable upload URL when the
profile signature is cleared; no image is copied.

AR supports submit/approve/return/reject and preserves direct confirmation
when no chain is enabled. Pending RV/CN reserve debt capacity in exact satang;
returned/rejected/cancelled documents release it without posting. CN also
reserves pre-tax/VAT capacity; BI submission checks pending settlements, and
BI cancellation cannot orphan a pending RV/CN. Final approval alone sets
debt/settles a receipt/posts a credit. AR corrections are editable only in
Draft or an explicitly returned snapshotted cycle.

Still required before removing the guard: enabled configuration and complete
submit/return/edit/resubmit/final-approval HTTP flows in a real PostgreSQL UAT
database, storage/role checks and physical-print review. Helper-level enabled
workflow tests pass under explicit test policy; production configuration and
routes cannot bypass the disabled rollout guard.
The Invoice preprinted-stationery component is deliberately unchanged.

API staging contracts:
- `GET /api/accounting-approvals/configuration` (admin): `{rolloutReady, configurations}`.
- `PUT /api/accounting-approvals/configuration/:docType` (admin):
  `{enabled, steps:[{kind:"role"|"user",targetId}], revision}`; saved row has
  incremented revision. Invalid targets return 400; stale revision/unavailable
  rollout return 409.
- `GET /api/accounting-approvals/pending`: eligible snapshotted current steps
  with review/document links; optional `page`/`pageSize` return
  `{data,total,page,pageSize,totalPages}`; legacy pending documents stay in module lists.
- `GET /api/accounting-approvals/:docType/:id`: snapshot, `canApprove`,
  `chainEnabled`, `status`, `updatedAt`, `docNo`, and `documentHref`, guarded by module view.
- Review actions call all eleven document `/:id/approve|return|reject`
  endpoints with `updatedAt` and required reason. Submit uses `/:id/submit`;
  AR endpoints retain `/:id/confirm` for unconfigured legacy behavior.

Confirmed next-phase rules: received cheques settle debt on receipt and
dishonour restores only cheque cash, keeping WHT/company bank fee settled;
SO never posts stock (IS owns stock issues);
inventory costing uses Moving Average per product/warehouse, and transfers
carry source-warehouse cost; notifications use the in-app channel.
AP debt uses supplier invoice/tax invoice and due date equals invoice date
plus credit term, manually editable. GL configuration is prepared, but
automatic posting and period closing must
remain disabled until Accounting supplies posting/tax/period policies. These
next-phase workflows are not implemented by the approval adapter batch alone;
their subsequent implementations and remaining boundaries are documented below.

Review the additive Prisma migration
`20261031160000_accounting_approval_snapshots` in an **isolated database first**.
It adds nullable snapshots to all eleven tables and two Accounting-only tables,
without rewriting historical documents. Apply through the normal reviewed
migration process only after backup, then `npm run db:generate`, API restart and
Accounting UI rebuild. No migration is run automatically, and applying the
migration does not enable approval chains. Keep the prior cancelled-Invoice
number-reuse migration and apply pending migrations in order.

### Product units

Open Master Data > หน่วยนับ (`/master?tab=units`) to add, edit or deactivate
Accounting-only units. Direct forms use `/master/units/new`, `/master/units/:id`
and `/master/units/:id/edit`, with the existing `master.view/create/update`
permissions, CSV/search/pagination and transactional audit history. Unit codes
and names are unique; names are limited to 40 characters. Deactivate rather than
permanently deleting units.

Editable unit fields in product Master Data, SO/Invoice lines, PO and CN load
active suggestions from `/api/accounting-access/lookups/units`. The lookup permits
Master viewers and AR/AP/Stock creators or editors without granting Master write
access. Navigation or window focus refreshes the list. Lookup failures are shown
with a retry button, not replaced with hardcoded defaults.

Choose a suggestion or type another unit; typing does not automatically add a
Master entry. Renaming/deactivating units does not rewrite existing product or
document unit strings. Stock workflows keep their fixed product/source units
without conversion. Sales units remain separate.

Before deploying, back up and review/apply the additive, re-runnable
[`accounting-units.sql`](../api/scripts/sql/accounting-units.sql) through the normal
database deployment process, then run `npm run db:generate` from `api` and restart
the API/rebuild the Accounting UI. The SQL seeds the 19 agreed units (Lot, Set,
เมตร, ตาราง, Pcs, Gallon, Pair, Mat, EA, AU, Bag, Unit, Job, Sheet, Box, KG,
ETC, ตัน, Roll) without overwriting existing entries or snapshots. The application
does not apply schema changes or seeds automatically.

### Purchase order approval (PO prerequisite for GR)

PO now has one-step approval for **both domestic and overseas** purchases, as
explicitly agreed for this phase. Open `/ap/vouchers?tab=po` and the separate PO
detail page to submit/review/print. The register includes status filtering and
purchase type; document view shows history with actor, time and reason.

| Action | Permission (plus ap.view) | Allowed state |
| --- | --- | --- |
| Create | ap.create | New Draft |
| Edit | ap.update | Draft / returned |
| Submit | ap.create | Draft / returned |
| Approve / return / reject | ap.approve | Pending |
| Cancel with reason | ap.cancel | Draft / returned / pending / approved |

The creator cannot approve their own PO, **including admin**. Return/reject/cancel
require a reason. Rejection/cancellation are terminal; no silently reopening an
approved order. Return/reject/cancel block when any noncancelled/nonrejected PS
or GR exists, including drafts and legacy records. Close/reverse downstream
documents through their own workflows first; cancelling PO does not reverse
stock or payments. Existing PS policy permitting Draft PO remains unchanged;
this round does not silently restrict previously agreed PS sources.

PO row locks serialize status, edits and files against PS/GR creation. Every
update/action/file upload/delete requires the latest `updatedAt`; stale/missing
revisions return 409. Updates retain linked product IDs instead of losing them
when a form is rehydrated. Submit/approve validate active supplier/product,
purchase type, supported VAT and server-calculated line totals. Historical POs
without a creator cannot be submitted without reconciliation.

PO evidence uses the shared transactional PV/CQ upload path: only PDF/JPG/PNG,
category `accounting-po`, one document binding, create or update permission,
Draft/returned only, with revision bump/audit/storage cleanup on rollback.
Files freeze in pending/approved/rejected/cancelled states. After uploading from
the detail page, load the fresh document revision before the next action.
Manual API callers must now send `updatedAt` for PUT/status/multipart upload/
DELETE; legacy PO file categories can be removed while editable but new uploads
must use `accounting-po`.

Printing displays the actual status and approval actor/date from saved history,
leaving the signature line blank (not a digital signature). New audit records
snapshot the actor name so later user renames do not rewrite approval identity.
Legacy approved documents without approval history are labelled honestly.
Printing/PDF does not submit/approve. No separate domestic/overseas approval
routing, supplier email, notification/inbox, FX or GL posting is included.

No new database schema/migration is required by **this PO approval batch**.
Deploy matching API/UI, verify role grants and run target PostgreSQL/concurrent-
user/storage/printer UAT; existing Accounting/master/PV/CQ rollout prerequisites
still apply. No shared SQL was executed or user API stopped.

The subsequent GR batch is implemented below; PO approval alone does not post stock.

### Goods receipts (GR)

Open AP > GR (`/ap/vouchers?tab=gr`); new/view/edit are separate pages under
`/ap/vouchers/gr/`. Search GR/PO/supplier, filter status, paginate 20 rows and
export **all filtered records** as UTF-8 BOM CSV using shared formula protection.
Use searchable approved-PO, matching-unit product/service and warehouse selectors.
Line cards show ordered, already received, pending elsewhere and remaining quantities
alongside the current receipt input, without a checkbox or horizontal scrolling.
Enter quantities only for lines received this time. Entering a quantity reveals
product/service mapping and applicable cost fields; leaving or clearing the
quantity to blank excludes that line from the receipt. Lines with no remaining
quantity cannot be added.
The `+`/`−` buttons and Up/Down keys step by one without exceeding the remaining
quantity. Manual entry still supports up to three decimal places.
Choose the receiver from active non-admin users with Accounting access. GR saves
the name from the selected account; editing an existing GR can keep its saved name.
The sender is no longer entered or shown on GR.
Add missing products/services in Master Data > Products & Services
(`/master?tab=products`), with active status and the exact PO unit. When no
matching product exists, the GR line links to this registry and offers a lookup
refresh without clearing entered quantities.

Only approved PO from active suppliers can be received. Every receipt line links
to an actual PO line; unmapped manual lines require explicit active master mapping
with the same unit. Mapping is fixed by PO or other pending/approved receipts.
No extra lines, unit conversion, PO price editing or automatic PO closing. Receive
up to three decimals; one PO and one warehouse per GR when goods exist. Separate
receipts support partial quantities and multiple warehouses. Services require no
warehouse and never change stock.

| Action | Permission (plus ap.view) | Effect |
| --- | --- | --- |
| Create Draft | ap.create | No quantity reservation / stock |
| Edit Draft / returned | ap.update | Revalidates current PO capacity |
| Submit | ap.create | Requires a saved receiver name and gr-receipt evidence; reserves PO quantity |
| Approve pending | ap.approve | Posts goods stock + movement, not service stock |
| Return / reject pending | ap.approve | Reason required; releases reservation |
| Cancel Draft / returned / pending / approved | ap.cancel | Date + reason; approved receipts reverse stock and restore PO capacity atomically |

Creators cannot approve their own GR, **including admin**. Return permits
correction and resubmission; rejection/cancellation are terminal. `GRYYMMXXXX`
is issued at Draft creation using Buddhist year/month; PO and receipt date then
remain immutable and issued numbers are not reused. On every submit/approve,
server calculations ignore forged ordered/received/remaining values and check
current PO capacity, active master/unit/warehouse and product-type snapshot.
Revisions guard every edit/action/file mutation; request keys deduplicate creates.

Evidence is PDF/JPG/PNG, category `gr-receipt`, bound only to this GR, editable
with create or update permission while Draft/returned. Submit/approve require
at least one receipt evidence file; files freeze after submission unless returned.
Shared storage limits, transactional audit and rollback cleanup apply.
New/edit GR forms can select multiple evidence files and upload them after saving
the Draft. If upload fails, the saved GR is explicitly shown; retry uploads only,
without creating another GR or saving the form again. Evidence upload controls
are also visible directly on the Draft/returned detail page.
Detail shows saved identities, quantities, actor/time/reason history and original/
reversal movement references. A4 full-frame printing includes blank signatures,
repeats headers and up to seven rows per page, prints every item once and blocks
print/Ctrl+P when text cannot fit at the minimum font size. Printing never approves.
This is the agreed generic GR sheet; no GR reference PDF was supplied.

GR locks GR -> PO -> warehouse; source/create lock PO. Warehouse row locks also
serialize the existing issue/return writers against GR balance creation/reversal.
Approval, balances, movements and audit are one transaction. Whole-document
approved cancellation requires enough available stock without consuming reserved
stock; no negative balance, erasure of original movements or duplicate reversal.
Cancellation date cannot precede receipt or the affected product's latest stock
movement. No supplier partial returns, damage/quarantine, costing, GL, multi-step
approval, inbox or notification is added. The subsequent Stock Issue and Stock
Return batches are documented below.

**Rollout:** review/backup/apply
[`accounting-goods-receipts.sql`](../api/scripts/sql/accounting-goods-receipts.sql)
after existing Accounting/master/PO/evidence prerequisites, then generate Prisma
and deploy matching API/UI. The additive script leaves old GR version 0/read-only;
PO with active legacy/unlinked GR is blocked until audited reconciliation. No
automatic backfill or old stock adjustment. No shared SQL was executed. Schema
validation passes; client generation encountered Windows engine-DLL `EPERM`.
An operator must arrange an API maintenance window, generate and restart; the
assistant did not stop the user's API.

Validation: API 115/115, focused voucher UI 21/21, production build/types/focused
lint/schema validation; browser 109 HTTP requests with no page errors, including
6+4 across warehouses, return/edit/resubmit, service 0.125 without stock, reversal,
role gates, evidence, responsive 320-1440px, 20+7 pagination and filtered CSV.
Actual A4 PDFs: 1 item = 1 page, 17 items = 3 pages; overlong text blocks printing.
Full UI 72/73: the pre-existing BI fixed-date fixture still fails. HTTP/browser
tests use real Express/auth/routes with transactional in-memory Prisma and storage
substitutes, not real PostgreSQL concurrency or actual storage. Target DB,
concurrent-user, storage and physical-printer UAT remain mandatory.

### Stock issues (IS)

Open Inventory > Stock issues (`/inventory?tab=issues`). Separate new/view/edit
pages live under `/inventory/issues/`; balance/movement tabs remain available.
Search IS/WO/requester/receiver, filter status, paginate 20 rows and export **all
filtered records** as formula-protected UTF-8 BOM CSV. The entry form uses
searchable warehouse/product/optional-WO selectors and line cards, not a modal or
a horizontally scrolling entry table.

One active warehouse per document; only active stored/manufactured products with
master units, no duplicate products/services/unit conversion. Quantities allow up
to three decimals. Requester and receiver names are mandatory. Requested and
planned issued are separate: request 10 / issue 5 cancels the remaining 5 on
approval, with no backorder. Individual zero-issued lines are allowed if another
line is positive. Draft/pending do not post **or reserve** stock.

| Action | Permission (plus inventory.view) | Effect |
| --- | --- | --- |
| Create Draft | inventory.create | Number and snapshots only |
| Edit Draft / returned | inventory.update | Revalidates active master/unit/type |
| Submit | inventory.create | Pending; no stock reservation |
| Approve pending | inventory.approve | Actual recorded issue; deducts planned issued quantities |
| Return / reject pending | inventory.approve | Reason required; return allows correction |
| Cancel Draft / returned / pending / approved | inventory.cancel | Reason + date; approved adds exactly issued stock back only after confirmation all goods physically returned |

Creators cannot approve their own issue, **including admin**. Insufficient current
available stock returns an explicit error: return for correction/reapproval; the
server never silently reduces the planned issue. Posting preserves reserved and
requires available = onHand - reserved, no negative stock. Approval, balances,
movements and audit are transactional under issue -> warehouse locks.

Whole-document approved cancellation requires a physical-return checkbox; its
confirmation is saved in audit. Active Draft/pending/approved returns block
cancellation. Date cannot precede issue or the latest affected stock event.
Linked reversals preserve original movements and cannot run twice. This is not
the partial Stock Return workflow.

`ISYYMMXXXX` is Buddhist-year/monthly, issued at Draft creation without number reuse.
Warehouse/date are immutable after issuance. Request keys deduplicate creates;
every edit/action/upload/delete needs the latest `updatedAt`. Legacy version 0
is read-only: no automatic conversion or changes to old stock.

Optional PDF/JPG/PNG evidence uses category `stock-issue`, a single issue binding,
Draft/returned only, create or update permission, transactional revision/audit
and rollback cleanup. Submit does not require evidence. Multipart clients must
omit JSON Content-Type. Detail shows saved quantities/identities/history and
original/reversal movements; stock movement tables link to IS/GR sources.

A4 printing uses the agreed generic full-frame form, eight items/page, repeated
headers and blank signature lines; no supplied IS reference template. It never
changes status and blocks print/Ctrl+P when text cannot fit. No costing/GL,
opening balances, transfers, inbox or notifications.

**Rollout:** backup/review/apply
[`accounting-stock-issues.sql`](../api/scripts/sql/accounting-stock-issues.sql)
after Accounting/master/GR/evidence prerequisites, generate Prisma, restart and
deploy matching API/UI; grant inventory approve/cancel explicitly. No shared SQL
or db push was run and no user API was stopped. Prisma validate **and generate
passed locally in this batch** (superseding earlier batches' DLL-lock failure);
this does not prove the shared database schema matches.

Validation: API 123/123; focused UI/navigation/access 15/15; production build,
types and focused lint pass. Full UI 77/78 retains the pre-existing BI fixed-date
fixture failure. Browser: 73 HTTP requests, no page errors, request10/issue5/
cancel5 plus zero-issued line, optional files, return/edit/resubmit, independent
roles, insufficient-stock error without auto-reduction, stock7->2->7/reserved2,
physical-return confirmation, 320-1440px, 20+7 pagination and filtered CSV.
Actual PDF: two items/one page and 17 items/three pages; long text blocks printing.
HTTP/browser use actual Express/auth/routes with isolated transactional in-memory
Prisma/storage substitutes, **not PostgreSQL concurrency or real storage UAT**.
Target DB, concurrent-user, storage and physical-printer UAT remain mandatory.

The subsequent Stock Return batch below replaces the old immediate-posting
return endpoint. Legacy and unlinked returns cannot be created through it.

### Stock returns (SR)

Open Inventory > Stock returns (`/inventory?tab=returns`). New/view/edit are
separate pages under `/inventory/returns/`. Search SR/IS/sender/receiver, filter
status, paginate 20 rows and export **all filtered records** as protected UTF-8
BOM CSV. Searchable source and line selectors show actual issued, previously
returned, pending elsewhere and returnable quantities in cards.

One SR references one **approved version1 IS** and its actual issued line IDs.
Only good stored/manufactured goods are accepted into the **original warehouse**,
with original snapshot units and max3 decimals. No services, zero-issued lines,
duplicate lines, unrelated products, damaged goods, unit conversion, different
warehouses or source-free returns. WO is copied as a reference without mutation.
Sender, receiver and return reason are mandatory.

Partial returns are supported. Approved + pending returns cannot exceed **issued**
quantity (not requested): issue5 -> return3 -> return2, then no further return.
Draft/returned do not reserve anything. Pending reserves source return capacity
but **does not add stock or change stock reserved**. Server recalculates under
IS row lock on save/submit/approve; client quantities/counters/warehouse are not
authoritative. Current master active/unit/type must still match the issue.
Snapshots preserve historical product identity despite master name changes.

| Action | Permission (plus inventory.view) | Effect |
| --- | --- | --- |
| Create Draft | inventory.create | Monthly number and saved source only |
| Edit Draft / returned | inventory.update | Source/date immutable; recalculate capacity |
| Submit | inventory.create | Pending reserves IS return capacity only |
| Approve pending | inventory.approve | Actual receipt of good goods, add stock/movements |
| Return / reject pending | inventory.approve | Mandatory reason; release pending capacity |
| Cancel active document | inventory.cancel | Mandatory date/reason; release source capacity; approved reverses stock only after physical removal confirmation |

No creator self-approval even admin. Every mutation requires latest `updatedAt`.
Request-key advisory locks deduplicate creates. Lock order SR -> IS -> warehouse;
IS cancellation checks all active SR under the same IS lock, including Draft/
returned. Posting, state and audit commit together; no duplicate stock movement.

Approved cancellation is whole-document only and requires confirmation that all
returned goods actually went back out. Confirmation is saved in audit. Linked
stock-out reversals require sufficient available without consuming reserved,
negative stock or hiding inconsistent balances. Date cannot precede return date
or latest affected stock event. Original movements/history are never erased.

Optional PDF/JPG/PNG evidence uses category `stock-return`, only this document
binding, Draft/returned only, create or update permission, revision/audit and
rollback storage cleanup. Files freeze while pending/approved or terminal.

`SRYYMMXXXX` is Buddhist-year/monthly, issued at Draft creation, no reuse. Legacy
version0 documents are read-only; active legacy/unmapped returns block further
returns on the source until reconciliation. The old immediate writer is removed,
not retained as a bypass. No legacy conversion/backfill or old stock adjustment.

Generic full-frame A4 shares the IS print layout/fit guard: eight rows/page,
saved identities/quantities, blank signatures, repeated headers, every row once.
Remaining quantities are labelled **at recording time**, not a live promise.
Printing never changes state; long text blocks print/Ctrl+P. Movement tables link
to SR/IS/GR sources. No damaged/quarantine/costing/GL/opening-balance entry/
transfer/inbox.

**Rollout:** backup/review/apply
[`accounting-stock-returns.sql`](../api/scripts/sql/accounting-stock-returns.sql)
after Accounting/master/GR/IS/evidence prerequisites, generate Prisma, restart
and deploy matching API/UI with inventory create/update/approve/cancel grants.
The additive SQL adds line FK/snapshots/lifecycle/evidence only; **no shared SQL/
db push or user API stop was performed**. Local Prisma validate/generate pass;
this is not confirmation of the shared database schema.

Validation: API 131/131, focused stock UI/navigation/access 20/20, build/types/
focused lint/schema/generate pass. Full UI 82/83 retains the existing BI fixed-date
fixture failure. Actual browser SR99 requests/0page errors: issue5 -> return3+2,
pending capacity without stock, files upload/delete, return/editor edit/maker
resubmit/approver receipt, physical removal and insufficient-stock cancellation,
stock2->5->7->4->2/reserved2, legacy/viewer, responsive320-1440px, 20+7 pages and
all-filtered CSV. Actual PDFs one item/one page, 17items/three pages with fitting
footers; long text blocks print. IS regression browser73 requests/0errors and its
1/3-page PDFs still pass after shared print helper extraction.

HTTP/browser use real Express/auth/routes with isolated serialized in-memory
Prisma/storage substitutes, **not real PostgreSQL locking/concurrency or storage**.
Target PostgreSQL/concurrent-user/storage/physical-printer UAT remains required.

### Stock Card (movement report)

Open Inventory > ประวัติการเคลื่อนย้ายสินค้า. The report requires a start/end date
and can filter by product and warehouse. It uses Bangkok calendar-day boundaries,
includes recorded GR/IS/SR movements and their linked reversals, and
orders equal timestamps by movement ID for repeatable running totals. Each
product/warehouse summary shows opening quantity (all movements before the
period), period receipts/issues and closing quantity; detail rows show balance
before and after each movement. Inactive products/warehouses remain selectable
for historical records.

The screen paginates movement rows by 20; CSV exports **all rows in the selected
period/filter**, not just the current page. Print/PDF uses a report table with
repeating column headers. The report reads movement history; it does not create
an opening balance, edit stock, value inventory, post GL, or reconcile/mutate
`StockBalance`. Historical data without corresponding movements will therefore
not be inferred from the current balance. This batch adds no schema change or
SQL rollout. If older movements are missing, the period opening quantity may
not match actual stock; verify movement-history completeness before using it to
close/reconcile a period. Movement rows use current product/warehouse master
labels; historical names are not snapshotted in `StockMovement`.

Validation: API **132/132**; focused Stock Card/IS/SR/navigation UI **18/18**;
production build, TypeScript and changed-source lint pass. Full UI **84/85**
retains the unrelated BI fixed-date fixture failure. API tests verify date
validation, Bangkok day boundaries, opening/running/closing arithmetic,
deterministic same-time ordering, no-movement periods, filters and inactive
lookup options. UI tests cover date defaults, balance CSV and report controls.
Tests use isolated Prisma substitutes; PostgreSQL and operational UAT are still
required.

### Stock opening balance (OB)

Open Inventory > ยอดยกมาคลัง (`/inventory?tab=opening-balances`); create, edit,
and view/approval use `/inventory/opening-balances/`. The form supports manual
count entry or CSV import with the exact header `productCode,countedQty` (up to
2,000 unique stored/manufactured products). The preview compares every
warehouse product with ledger movements and StockBalance; it blocks saving to
approval when the two disagree and requires a counted quantity for every
non-zero book balance.

The Accounting product register can import the 14-column CSV exported from the
Thai product report. On Master > products, choose **นำเข้ารายงานสินค้า CSV**,
review the parsed rows (including changing each product type), then confirm.
The importer creates new codes only, skips codes already present, and audits
each created product; it does not update existing records. Imported products
default to stored and active, with blank category and zero price/cost. Report
stock, incoming, outgoing, and reserved
columns are intentionally ignored; reconcile their physical counts separately
through the opening-balance workflow. Review service-type entries (for example
work/charge items) in the product register before using the stock workflow.

The selected count is the physical quantity at the end of the day before the
company cutover date. Submission snapshots the movement-derived book quantity
and calculates `counted - book`; only that delta posts to StockBalance after an
independent approver approves, and submission is allowed only on/after the
cutover date so stock is not adjusted before it takes effect. Draft/pending documents do not post stock.
Negative deltas cannot consume reserved quantities. The first submission
locks the company-wide cutover date; only one non-rejected/non-cancelled
document can be active per warehouse/date. Approved documents are immutable;
cancellation is dated no later than today and creates a reversal only if
there are no later movements or reservations on affected products.

SQL rollout is additive at
`api/scripts/sql/accounting-stock-opening-balances.sql`; review and back up the
target database before applying it. No SQL, `db push`, reset, or database
mutation was run for this implementation. The API/UI tests use isolated
in-memory Prisma substitutes; validate the real PostgreSQL schema, locking,
concurrent posting, and target data before production UAT.

### Cheque payments (CQ)

Open AP > cheque payments (`/ap/vouchers?tab=cq`); new/view/edit are separate pages
under `/ap/vouchers/cq/`. The register searches CQ/PV/cheque number/payee/company
bank/account, filters status, paginates 20 rows and exports **all filtered rows**
as UTF-8 BOM CSV, not just the current page. Account/cheque numbers remain text;
existing CSV escaping/formula protection is reused. `ap.view` permits read/print/
CSV; no separate export permission is introduced.

Select one new approved/unpaid **cheque-method PV at its full net amount** using
a searchable dropdown. Saved PV/PS/PO/supplier/amount snapshots do not follow later
master edits. Company payer bank/name/branch/account are entered on CQ; this is not
the supplier's receiving account and no company bank master is introduced.
Account numbers accept 6-30 digits, optional spaces/hyphens, retain leading zeros,
and normalize for uniqueness; cheque numbers accept letters/digits and normalize
to uppercase. Bank account + cheque number cannot be reused even after cancellation.
Legacy normalized identities are checked too, without rewriting old rows.

`CQYYMMXXXX` is a Buddhist-year monthly sequence issued at creation, separate from the
bank's cheque number; cancelled document numbers are never reused. PV/account/
cheque number/document date become immutable on creation to preserve numbering
and identity history. `ap.update` can edit other fields only while Prepared.

| Transition | Permission (plus ap.view) | Required data |
| --- | --- | --- |
| Create Prepared | ap.create | PV, document/cheque dates, bank/branch/account, cheque number, payee |
| Prepared -> Printed | ap.create | Actual cheque-printing date |
| Printed -> Signed | ap.approve | Signing date and signer's name |
| Signed -> Released | ap.pay | Release date, recipient and cq-release evidence |
| Released -> Cleared | ap.pay | Bank clearing date, reference and cq-clear evidence |
| Cancel before release | ap.cancel | Date and reason |
| Reverse after release/clear | ap.cancel + ap.pay | Date, reason, reference and cq-reversal evidence |

No step skipping. Recording signing is not another approval of PV; a creator
with `ap.approve` may record an externally signed cheque, as agreed. Dates are
chronological, CQ document date is not before PV, clearing cannot precede the
cheque date, and **postdated cheques may be released before their cheque date**.
Released atomically sets PV paidAt/by/recipient/payer bank/reference; Cleared
stores a separate bank date and never pays PV twice. These actions record events
performed outside the application; no bank transfer, stop-payment or bank API
operation occurs.

Cancellation before release leaves PV approved/unpaid for a replacement cheque
with a new number. Cancellation after release/clear atomically cancels CQ and
reverses/cancels PV, preserving original payment/clearing/evidence/history. It
releases PS for a **new PV**, not re-payment of the old PV, and never cancels PS or
releases its PO capacity. Verify return/stop-payment/refund externally first.
Active cheques block direct PV cancellation; PV links to CQ for the correct
reversal process. Legacy CQ/linked legacy PV remain read-only until reconciled.

Evidence uses existing upload storage/size limits with PDF/JPG/PNG restrictions.
Prepared/Printed document evidence needs create or update; Signed release evidence
needs pay; Released clearing evidence needs pay, and Released/Cleared reversal
evidence needs pay+cancel. Each completed stage's evidence freezes; cancelled
records cannot change attachments. Revisions guard uploads/deletes/status/edit;
request keys deduplicate creation/retries. CQ locks CQ -> PV -> PS -> PO, creation
locks PV -> PS -> PO; payment/reversal/audit changes share one transaction.

**Printing:** A4 cheque-details sheet with company/PV/PS/PO references, bank and
payee, amount, dates/references/status/reversal and blank signatures. It is **not
bank cheque overprinting**. Viewing/printing/PDF never advances status: Printed
must be explicitly recorded after actual external printing. Long text is fitted
within a minimum font size; overflow blocks printing with an explicit error.

**Rollout:** Back up/review and apply
[`accounting-cheque-payments.sql`](../api/scripts/sql/accounting-cheque-payments.sql)
after Accounting/master/PS/PV/attachment prerequisites. New lifecycle/evidence/
snapshots/stage fields and unique indexes are additive; legacy numbers, money and
statuses are unchanged. Existing raw bank/cheque unique constraint is retained,
with normalized identity and active-PV indexes as new-record backstops. Reconcile
legacy data separately; do not relabel it version 1 without audited migration.
No shared SQL was applied. Schema validation passes; Prisma client generation hit
Windows engine-DLL `EPERM` again. Operator must stop API, run `npx prisma generate`
in `api`, restart and deploy matching UI/API. No user API process was stopped.

Automated HTTP/browser tests use real Express/auth/middleware/routes with a
transactional in-memory Prisma and isolated storage substitute. Target PostgreSQL/
concurrent-user, actual storage and physical-printer UAT are required. This does
not deliver physical cheque templates, banking integration/reconciliation feeds,
GL/Stock, retention release, multi-step routing, inbox/notifications or redesigned
financial reports. GR, Stock Issue and Stock Return have subsequently been
implemented above; full stock reporting and costing policies remain open.

### Payment vouchers (PV)

Open AP > PV (`/ap/vouchers?tab=pv`); new/view/edit use separate pages under
`/ap/vouchers/pv/`. Search PV/PS/PO/contractor, filter lifecycle/payment state and
paginate 20 rows. A searchable source dropdown selects **one new approved PS at
its full net amount**. Items, supplier snapshot, VAT, WHT and retention come from
PS; forged client totals are ignored. PR/PO direct, partial/multiple sources,
multiple methods, advance payment, GL/Stock and retention release are excluded.

Draft/returned can be edited. Submit -> pending -> approved is one-step approval;
pending can be returned or rejected. Draft and returned reserve the PS; rejected
and cancelled release it. Approved means **waiting for payment**, not paid.
Permissions: `ap.view` reads/prints, `ap.create` creates/submits, `ap.update` edits,
`ap.approve` approves/returns/rejects, `ap.cancel` cancels and **`ap.pay` records
actual cash/transfer payment**. Assign the new action to the appropriate Accounting
roles. Creators cannot approve their own voucher, even admin; a separately
authorized creator/approver may record payment. Return/reject/cancel need reasons.
Numbers are issued at Draft creation as `PVYYMMXXXX`, Buddhist year/month,
monthly atomic sequence; cancelled/rejected numbers are never reused.

Cash needs the actual date and recipient. Transfer additionally needs payer/payee
bank accounts, payment reference and a `pv-payment` attachment. Payment dates must
not precede PV/PS dates. Before submitting a PS with WHT, enter individual/company
taxpayer type and a tax description/reference. No 50 Tawi or PND3/53 is generated.
These actions **record a transaction performed outside the system**; they do not
send bank transfers. Approval/payment freezes document/payment evidence.

Cancellation after payment is an explicit manual reversal, requiring both
`ap.cancel` and `ap.pay`, a reason, reversal date/reference and `pv-reversal`
evidence. It preserves payment/reversal history, releases PS for a new PV, and
does not cancel PS or release its PO capacity. Reversal dates cannot precede the
payment. Unpaid cancellation needs `ap.cancel` and a reason, not reversal proof.
Evidence uses the existing upload storage, file limits and PDF/JPG/PNG restrictions:
document/payment files may be managed on Draft/returned with create or update;
payment evidence on approved/unpaid requires pay; reversal evidence on
approved/paid requires pay+cancel. Closed states are immutable.

Cheque PV cannot be manually paid using the cash/transfer action. The CQ process
above now handles preparation/signing/release/clearance/reversal: release records
PV paid; clearance records a separate bank date. Active cheques block direct PV
cancellation; follow the CQ link for evidence and reversal. Legacy PV/linked
cheque mutations remain blocked for reconciliation.

Printing adapts the supplied PV reference to blank A4: journal/detail/debit-credit
grid, bank/payment table and five blank signature boxes, with eight source lines
per page and final totals on the last page. Account/department/project codes stay
blank; debit/credit is a PS allocation summary, **not GL posting**. Draft/cancelled/
reversed/payment state markings are retained. Long text is fitted within a minimum
font size; unfit content explicitly blocks printing instead of truncating.

**Rollout:** Review/backup and apply
[`accounting-payment-vouchers.sql`](../api/scripts/sql/accounting-payment-vouchers.sql)
after Accounting/master/PS/attachment prerequisites. It adds lifecycle/payment/
reversal/snapshot/evidence fields and indexes, including an active-PS uniqueness
backstop; it does not change legacy amounts/status. Legacy remains version 0,
read-only, and active legacy PV still reserves PS. Reconcile/migrate separately.
No shared SQL was applied here. Prisma schema validation and production build/
types passed; client generation encountered Windows loaded-engine DLL `EPERM`.
Operator must stop the API, run `npx prisma generate` in `api`, restart and deploy
matching UI/API. Automated HTTP/browser tests use real Express/auth/routes and a
transactional in-memory Prisma substitute; PostgreSQL/concurrent-user, real
evidence-storage and physical-printer UAT remain required.

### Contractor payment requests (PS)

Open **ใบเบิกจ่ายผู้รับเหมา (PS)** in **Sale** (`/contractor-payments`). The
register supports PS/PO/contractor search, status filtering
and 20-row server pagination. PO selection is searchable, dates use dd/mm/yyyy,
and each request has multiple before-VAT amount lines, remarks and record history.

Set `NEXT_PUBLIC_SALE_UI_URL` to the Sale origin **before building Accounting**
(e.g. `https://sale.example.com`). Accounting's PV detail links back to the
source PS in Sale, and old Accounting PS bookmarks redirect to Sale. Development
defaults to `http://localhost:3000`; without a configured production URL, PV
still shows the PS number and works, but cannot link across apps.

The agreed interim scope permits noncancelled/nonrejected Draft POs. The supplier
comes from PO, with a saved identity/address snapshot. VAT follows PO; user-entered
WHT and retention rates start at zero and apply to the before-VAT sum. Amounts are
recalculated by the API in satang, with independent before-VAT/VAT/gross PO caps.
Draft does not reserve capacity. Submit reserves it; pending/approved requests
consume capacity, and return/reject/cancel release it. Printed cumulative amounts
are snapshots at save/submit/approval, not live balances or cash paid.

Configure `ps_view`, `ps_create` (create/submit), `ps_update`, `ps_approve`
(approve/return/reject), and `ps_cancel` in Sale's Roles page. Sale's
**Approval Flow → ใบเบิกจ่ายผู้รับเหมา (PS)** is independent of Commission
and Accounting. Save at least one ordered step before submitting a PS. Each step
allows one role or either of two roles; approvers must have both PS view and
approval permissions. The creator cannot review their own request, and admin
cannot bypass a stage. Existing submissions and resubmissions of returned Sale PS
keep their snapshotted chain; changes apply to new submissions. Existing pending
PS without a managed chain can finish in one step in Sale. A pending PS with an
old Accounting chain keeps that chain; reviewers must also have Sale PS permissions.
Return/reject/cancel require a reason. Approved records cannot be edited.
PS uses a new `PSYYMMXXX-Rround` at Draft creation; PO+round is unique even
after rejection/cancellation.

PO edits are blocked while pending/approved PS exists. All PS mutations, round
checks, reservations and audit writes share transactions and PO row locks, with
revision checks and create request-key deduplication. Accounting PV can use the
full PS only after the final approval; PS cancellation is blocked by any referencing
PV except cancelled/rejected under the shared lock order. Payment/reversal does
not independently release PS's PO reservation.

PS prints on blank A4 paper, eight lines per page with totals on the final page,
status markings and saved approval signatures where available. Overflow blocks printing and asks for
shorter text. No PS-specific reference PDF was supplied; this is the agreed plain
paper layout, not a claim of matching an existing PS form. No cash, GL or Stock
posting, retention release, email/inbox or FX is included.

**Rollout:** No PS data migration is needed for the move. Deploy API, Sale and
Accounting together. Keep both UI directories in the Sale build checkout because
the print/form helpers are shared. The existing `20261031160000_accounting_approval_snapshots`
migration supplies the configuration table and snapshot fields required by Sale PS;
it must already be applied. An old Accounting PS setting does not become a Sale
PS setting. For initial database setup, review/backup and run
[`accounting-contractor-payments.sql`](../api/scripts/sql/accounting-contractor-payments.sql)
after the prior Accounting/master scripts. It adds fields/indexes without changing
legacy amounts/status. Duplicate existing PO/round pairs abort the script for
manual reconciliation. Existing PS remains lifecycleVersion=0/read-only; unresolved
noncancelled/nonrejected Legacy PS blocks new requests on that PO. Do not relabel
legacy rows as version 1 without a separate audited data migration.
Stop API, run `npx prisma generate` in `api`, restart and deploy UI together.
Generation here encountered the Windows DLL lock (`EPERM`); no user process was
stopped and no shared SQL was applied. Real PostgreSQL/concurrent-user and physical
printer UAT are still required. Automated browser tests used the real Express
routes/auth with a transactional in-memory Prisma substitute.

### Accounting master data (six groups)

Customer, Accounting Sale, Supplier/Contractor, Product/Service, Warehouse and
Chart of Accounts now have full-page new/detail/edit routes. Their registers
support search, active status filtering, 20-row pagination and CSV export of all
filtered records (not just the visible page). Products additionally filter by
type, suppliers by supplier type, and accounts by category.

Customer branches/addresses and primary/secondary Accounting Sales are preserved.
Suppliers support multiple branches with contact/billing addresses and multiple
bank accounts per branch; select exactly one default branch and one default bank
when a branch has banks. Existing scalar supplier fields remain compatible and
mirror the selected default address/bank. PO defaults use the selected branch;
saved PO printing uses a supplier identity snapshot rather than the live master.

Codes/names are required and codes unique. Domestic Tax ID is optional but must
be 13 digits if entered; duplicates warn without blocking. Overseas supplier IDs
are not restricted to 13 digits. Prices/costs are nonnegative two-decimal values,
credit days are nonnegative integers, and emails support comma-separated entries.
Editing a referenced product cannot change its stored/manufactured/service type.
Warehouse description/location and account header/detail/mapping are editable.
These actions do not post GL or change Stock quantities/valuation.

Existing `master.view/create/update/delete` permissions apply. Record history
shows transactional before/after values, actor and time, with pagination. Old
records without audit entries are labelled as such. Permanent deletion requires
confirmation and is rejected when references exist; use inactive status instead.
Master lookups exclude inactive entries; new document writes also validate their
master references. Historical documents remain readable. Invoice-based BI/RV/CN
retain the agreed snapshot/debt settlement rules rather than re-reading customer
master identity. CSV contains nested branch/address/bank objects as JSON cells,
has a UTF-8 BOM, quoted fields and spreadsheet formula protection. Export/history
use the existing Master view permission, not a new per-field or export permission.

**Rollout:** Back up/review and apply
[`accounting-master-data.sql`](../api/scripts/sql/accounting-master-data.sql) after
the existing Accounting tables/scripts. It seeds missing supplier branches/banks
from scalar data and fills only missing PO snapshots with currently available
identity; it cannot recover earlier identity edits. No balance/status changes.
Stop the API, run `npx prisma generate` in `api`, restart it, and deploy this UI
together. Generation in this session encountered Windows `EPERM` on a loaded
engine DLL; no unrelated/user API process was stopped. Schema validation passed,
but target DB rollout and real-data/concurrency UAT remain pending.

This master-data batch alone did not include stock or approval workflows.
Later sections document opening balances, transfers/thresholds/valuation,
Accounting approval staging and in-app notifications. Automatic GL/journals,
period closing, sublocations and advanced business reports remain outside the
verified implementation. API tests use transactional Prisma substitutes; browser checks
exercise the real Express routes/validators, not a target PostgreSQL database.

The root layout owns the shared sidebar and header so they remain mounted while
switching between Accounting pages. The blue sidebar groups AR, AP, inventory,
master data and reports into collapsible parent/child menus. Mobile navigation
uses the same hierarchy in a drawer.
On desktop, the header's sidebar button collapses the menu to a 72px icon rail
and expands the content area. Icon tooltips identify each menu; selecting a parent
icon expands the sidebar and opens that group. The collapsed state survives page
navigation, and opening the mobile drawer restores the full menu.

### Mobile and tablet layouts

Below 1024px the sidebar is an off-canvas drawer; at 1024px and above the desktop
sidebar and collapse button are available. The drawer locks background scrolling,
keeps keyboard focus inside, closes with Escape and restores focus to its opener.
Rotating/resizing to desktop closes the drawer and releases the scroll lock.
Hidden mobile navigation is not keyboard-focusable.

Tables scroll horizontally inside their containers rather than widening the page.
Touch-layout buttons and form controls have a minimum 44px height; text controls
use 16px text to avoid iOS focus zoom. Creation dialogs scroll within the dynamic
viewport, including short landscape screens, so their final actions stay reachable.

Responsive validation uses browser viewport emulation with mocked API responses:
320x568, 390x844, 768x1024, 1024x768 and 1180x820 across 11 protected pages, plus
all six creation dialogs at 320x568, 844x390 and 768x1024. Physical-device Safari
and Android keyboard behavior should still be checked during device acceptance.

Former in-page tabs are now sidebar links with a `tab` query parameter, such as
`/master?tab=suppliers` and `/reports?tab=apAging`. Refresh, direct links and browser
Back/Forward preserve the selected section. URLs without a tab (or with an unknown
tab) select the first section, as before. Customer and supplier detail/edit routes
highlight their corresponding master-data menu.

## Local development

Start the shared backend first:

```powershell
npm --prefix api start
```

Start this UI from the repository root:

```powershell
npm --prefix accounting-ui run dev
```

Open http://localhost:3001. The existing Sales UI can continue running on port 3000.

## API configuration

The development default is `http://localhost:4000/api`. Set `API_URL` when the API is hosted elsewhere:

```env
API_URL=https://api.example.com/api
```

Browser requests use the local `/api/*` rewrite, so authentication remains same-origin from the Accounting UI. Session storage keys match the existing UI: `gd_token`, `gd_refresh`, and `gd_user`.

The API still validates the browser's `Origin` header forwarded by the rewrite. Include
`http://localhost:3001` in `CORS_ORIGIN` in `api/.env`, alongside the existing Sales UI
origins, and restart the API after changing it. For a deployed Accounting UI, allow
its exact origin instead. A `CORS: origin ... not allowed` error is an API origin
configuration issue, not a user role or password rejection.

## Accounting roles and access

Accounting uses separate `AccountingRole` and `AccountingUserRole` records. It does
not change `User.role`, legacy role settings, login credentials, or the Sales UI.
Each user can have one Accounting role.

- Existing users with legacy role `admin` have full Accounting access and are the
  only users who can manage Accounting roles and assignments.
- All other users start without Accounting access, including legacy directors and
  managers. Create a role and assign it explicitly.
- In Accounting, open **บทบาท & สิทธิ์ Accounting** (`/settings/access`), create a
  role with the desired permissions, then select that role beside each user.
  Select **ไม่มีสิทธิ์ Accounting** to revoke access.
- Permissions cover AR (including receipts), AP, inventory, master data, and
  reports. Only operations currently supported by the API appear. A write
  permission requires view permission in the same module. Read-only lookup
  endpoints supply dropdown options to transaction creators without granting
  master-data management access.
- Role updates and revocations take effect on the next API request, including
  existing sessions. The UI rechecks access in the background on route changes and window focus, hides
  unavailable menus, and disables create actions for viewers. Dashboard access is
  included with any assigned role; its current content is a static placeholder.
  The initial session check still blocks rendering; subsequent checks retain
  same-session access while pending to avoid replacing the entire screen.
  Each destination is checked against the current permissions immediately.
  A failed refresh or revoked permission displays the access/error screen rather
  than silently keeping stale authorization. Public/auth pages clear cached access.
- These checks protect the Accounting API routes themselves, regardless of which
  client calls them. Legacy Sales routes and their existing policies are unchanged.

Apply `api/prisma/migrations/20261020140000_accounting_roles/migration.sql` and run
`npx prisma generate` from `api/` before starting the updated backend.
On a database with a consistent migration history, use the normal Prisma migration
deployment workflow instead of applying SQL manually. Do not reset a shared
database or deploy unrelated pending migrations to install this feature. If this
SQL is applied separately, record only this migration with
`prisma migrate resolve --applied 20261020140000_accounting_roles` from `api/`.

Role-management endpoints are under `/api/accounting-access`: `/me`, `/roles`,
and `/users/:id/role`. These are separate from the legacy `/api/users` and settings
endpoints. The role-assignment endpoint accepts `{ "roleId": "..." }` or
`{ "roleId": null }` to revoke access.

## Accounting customers and Sales registry

Open **ผังบัญชี & ข้อมูลหลัก** (`/master`):

- **ลูกค้า (Customer)** supports create, detail view, edit, search, active/inactive
  filtering, contact information, VAT and credit terms (including zero days).
  Customer name is required. Leave the code blank when creating to assign
  `C0001`, `C0002`, ... at save time, or enter a manual code.
  The counter continues above existing C-number customer codes (including inactive
  records and historical branch codes), does not reset by year, and rolls back
  with failed saves. A transactional counter, unique constraint and bounded
  retries protect concurrent creates. Editing still requires a code and does not
  renumber existing customers. No database migration is needed; the existing
  document sequence table holds the counter.
  Code uniqueness is enforced by the database.
  Duplicate Tax IDs produce a visible warning, not a new tax-identity uniqueness
  rule.
- Each customer has multiple branches identified by a code unique within that
  customer. Each branch has multiple labelled billing, shipping, or combined
  addresses. The first branch is the default; a dedicated billing/shipping
  address takes precedence over a combined address.
- **Sale บัญชี** is an independent Accounting registry with its own code, name,
  contact information and active status. It is neither a Sales customer nor a
  login/user account. Create the registry entry before assigning it to a customer.
  Deactivated Sale entries cannot be newly assigned but remain visible on
  customers already assigned to them.
- Creating requires `master.create`; editing and changing active status require
  `master.update`. Viewers can inspect customer details but cannot save.
  Saves are transactional and audited. The form sends `updatedAt` to reject
  stale edits; on a conflict, close the form, reload, and reopen the record.

Invoice customer selection loads the Accounting Sale, VAT, credit term, Tax ID,
default branch and matching addresses. Branch and billing/shipping addresses are
selectable, and VAT/credit term can be overridden on the Invoice. Due date is
Invoice date plus credit days. The API validates branch/address ownership and
stores address, Sale-name and VAT snapshots so later master-data changes do not
rewrite those fields on existing Invoices. Legacy `salesId` retains its existing
creator-user meaning; `responsibleSaleId` references the Accounting Sale registry.
The Invoice form lets users choose an active primary or secondary Accounting Sale
assigned to the selected customer, or leave it unspecified. Selecting a customer
or copying a new SO defaults to the active primary Sale. The API validates the
assignment and stores the selected Sale's name, ignoring client-supplied names.
Editing keeps the saved Sale and name even if the customer assignment or Sale
master later changes; choosing a different Sale requires an active assignment.
This does not add Invoice editing or complete the other AR document workflows.

### Database rollout

The new schema requires
`api/prisma/migrations/20261021020000_account_customer_management/migration.sql`
and a regenerated Prisma client **before** starting the updated API.
The migration preserves existing customers, creates one initial branch per
customer (with a `LEGACY` branch-code placeholder to review), and copies each
non-empty legacy address into that branch.
It does not invent missing customer codes or Sale assignments; complete those
on the customer edit form. The original scalar address columns remain as a
first-branch projection for existing readers.

Customer API writes now use `branches: [{ id?, code, name, addresses:
[{ id?, label, kind, address }] }]`, where `kind` is `billing`, `shipping` or
`both`. New customers require a code and at least one branch/address.
Scalar-only address updates are rejected explicitly; migrate older writers to
the structured payload. Customer updates omitting branches preserve them.
Accounting Sale endpoints are `GET/POST /api/account-sales` and
`PUT /api/account-sales/:id`, protected by the master-data permissions.
The AR-only customer lookup includes defaults/branches without granting
master-data write access.

Use the normal reviewed migration deployment process on a database with a
consistent history. If history differs, **do not run all pending migrations or
reset the database**. First verify the existing schema, then have the database
operator apply only this migration in a transaction and mark only
`20261021020000_account_customer_management` as applied. This change prepares the
migration only; it does not apply it to a shared database.

### Production data protection

The Customer change must not modify the legacy Sales UI, Sales customer/product
tables, users, quotations, work orders or their existing data. The new Sale
registry is `account_sales`, not the existing Sales users.

This migration is additive and Accounting-only:

- Create three new Accounting tables.
- Add nullable columns to `account_customers` and `invoices`. Existing column
  values and rows are not updated or deleted; the new columns start as NULL.
- Read existing Accounting customer addresses and insert copies into the new
  branch/address tables only. This is not a Sales customer import.
- No reset, seed, cleanup, merge, DROP, TRUNCATE, or UPDATE of existing rows.
  The canonical API tests include a static migration guard for this scope;
  this is not a substitute for testing the SQL against a restored database.

Deploying application code is not a database migration. The current `npm start`
only starts Node; inspect the actual hosting provider's build/pre-deploy/start
commands separately. Do not use `db:migrate` (development migration), `db:reset`,
`db:seed`, reset/cleanup scripts, `prisma db push`, or blanket migration deployment
against the divergent production history.

Before rollout, back up the database and verify it can be restored. Rehearse
only this migration against the restored copy, compare existing table row counts
and values before/after, and smoke-test both Sales and Accounting. Schedule the
schema change because ALTER TABLE can briefly lock Accounting tables. Apply only
the reviewed migration with explicit operator approval, generate the client, and
then start the updated API/UI. Deploying the new code without its schema can
break Accounting customer and Invoice requests even though it does not erase
data. If application rollback is needed, retain the additive schema; do not drop
new tables or columns containing user-entered data.

### Fax, secondary Sales and branch contacts

Customers have a fax field, a primary **Sale หลัก** (`responsibleSaleId`) and
optional **Sale รอง** (`secondarySaleIds`, stored in
`account_customer_secondary_sales`). Each branch can store its own contact
person, phone, fax and email. Email fields accept multiple addresses separated
by `,` or `;`. Updates omitting `secondarySaleIds` keep existing secondary Sales.

These columns/table are added by the idempotent, additive script
`api/scripts/sql/account-customer-import-support.sql` (ADD COLUMN IF NOT EXISTS /
CREATE TABLE IF NOT EXISTS only). Apply it, with approval and after a backup,
before deploying this API version.

### Importing customers from CSV

`api/scripts/import-account-customers.js` imports `Data/customer.csv` into the
Accounting customer tables only. Rules: rows sharing a valid 13-digit Tax ID
become one customer with one branch per original code, except configured Tax IDs
shared by different companies (`--separate-tax`), which become one customer per
company name; `*` Sale is the primary
Sale and other listed Sales are secondary; blank credit defaults to 30 days and
VAT to 7%; rows without an address are imported with a branch that has no
address (flagged "ยังไม่มีที่อยู่" in the customer list) and need an address
added before issuing documents. Branch addresses are optional in the API/UI.

1. Back up the database.
2. Apply `account-customer-import-support.sql`.
3. Dry run (no DB connection): `npm run db:import:account-customers:dry -- --report=plan.json`
4. Rehearse against the DB inside a rolled-back transaction:
   `node scripts/import-account-customers.js --check-db`
5. Import: `npm run db:import:account-customers:apply -- --performed-by=<userId>`

The import is insert-only: a customer is skipped when any of its codes, branch
codes or Tax ID already exists; it never updates or deletes Accounting rows and
never reads or writes Sales tables or users. Missing Accounting Sales are created
in `account_sales`.

## Accounting Purchase Orders

PO creation, editing and detail/printing use full pages at `/ap/vouchers/new`,
`/ap/vouchers/:id/edit` and `/ap/vouchers/:id`. They support direct links and
browser history; the PO sidebar entry stays selected on each page.

The PO form supports optional references to multiple active Sale PRs. PRs are
linked by their document numbers only; their item lines are not copied into the
PO. PO lines are entered separately and support multiple rows, item code,
description, quantity, unit, unit price, line discount and remark. Totals are
recomputed by the API using the existing 7% VAT convention or No VAT selection.
The supplier lookup supplies the initial supplier name, address, contact,
payment term, purchase type and VAT setting; these values can be adjusted on
the draft PO. Drafts can be edited and printed/downloaded through the browser's
print dialog. Approval and email delivery are not part of this phase.

The printable document uses the attached PO image as its layout reference and
reads company identity from the existing Settings record. The creator's name and
signature come from the user record. Approval signature areas remain unfilled
because this phase does not include an approval workflow. No unconfirmed footer
terms are added. Both PR attachments and PO-uploaded attachments are listed on
the document.

Before deploying these changes, back up the database and have an operator review
and apply `api/scripts/sql/accounting-purchase-orders.sql` to the target database.
It adds PO fields, attachment linkage, and a many-to-many PR reference table, and
backfills existing single-PR links. Generate the Prisma client from `api/` after
the reviewed schema rollout, then restart the API so it loads the generated
client. `Attachment.purchaseOrderId` maps to the SQL column `purchase_order_id`;
do not add a separate camel-case column. Do not apply a blanket migration or
reset a shared database.

## Billing Notes (BI)

Open **ลูกหนี้ / รับชำระเงิน → ใบวางบิล**. The existing
`/ar/invoices?tab=billingNotes` opens the new register; direct pages are
`/ar/billing-notes`, `/ar/billing-notes/new`, `/ar/billing-notes/:id` and
`/ar/billing-notes/:id/edit`.

- Choose one customer and multiple confirmed new-lifecycle invoices with positive
  outstanding balances. Each billing amount can be partial, strictly positive and
  at most the current outstanding balance. The API recomputes the total in satang.
- Selecting a customer or changing the billing date fills the expected payment
  date with billing date + customer credit days (calendar days, including holidays).
  The date remains manually editable. Opening a saved Draft preserves its saved date.
- A given Invoice can be reserved by only one non-cancelled, not-completed BI,
  including Draft and existing legacy BI records. RV completion releases the
  remaining debt for rebilling; partial payment alone does not. Source checks run
  under shared, sorted Invoice locks, followed by BI locks.
- `ar.create` permits create/edit Draft, direct confirmation and reason-required
  cancellation. Confirmed documents cannot be edited. `ar.view` permits read/print.
  BI never creates/reduces Invoice debt and never posts Stock or GL.
- Confirmation checks current balances again; a changed balance requires Draft
  review, not silent confirmation of stale amounts. Cancellation and Draft edits
  are blocked by effective confirmed RV/CN after the BI was created (or a
  confirmed RV explicitly linked to that BI). RV confirmation time, not Draft
  creation/document date, is used for new receipts. Draft RV does not block BI.
  Cancellation also rejects inconsistent remaining balances. No force-cancel or
  downstream reversal is included.
- Customer identity/address and invoice number/date/due date/net amount are saved
  as snapshots. Printed totals are billing snapshots, not current AR balances.
  During Draft editing the form shows the linked invoices' current outstanding.
- Printing recreates the full form on **plain paper** from
  [ใบวางบิล.pdf](../Doc/accounting/ใบวางบิล.pdf), unlike Invoice data-only printing.
  It includes the configured company name/tax ID, customer/document boxes, seven columns, final-page
  total, remarks and blank billing-party/recipient signature areas.
  The company header uses the Sale Thai address
  "98 หมู่ที่ 6 ต.คลองสี่ อ.คลองหลวง จ.ปทุมธานี 12120" and telephone
  "02-1507694-5" on every page, without changing customer address snapshots
  or company Settings used by other documents.
  The final-page total includes Thai amount words in the adjacent merged cell:
  whole baht ends in "บาทถ้วน"; fractional amounts use baht and satang.
  A4 portrait, 17 invoices per page; headers/page numbers repeat, rows do not. Print is enabled
  only for confirmed new records after text-fit validation. Use actual size 100%
  with browser headers/footers off and run physical-printer UAT.
  Body and invoice rows use 12 pt, company/document headings 18 pt; fitted fields
  shrink only when needed, down to 9 pt, and block printing if text still overflows.
  Invoice numbers, invoice/due dates and footer summary text are centered;
  numeric amounts remain right-aligned in preview and print.
  The company logo (`public/logo.jpg`, also used on Purchase Orders) appears
  at the upper left on every page, with reserved space beside the centered header.
- Run the reviewed additive
  [accounting-billing-notes.sql](../api/scripts/sql/accounting-billing-notes.sql)
  after backup and the SO/Invoice prerequisites. Generate Prisma, restart the API
  and deploy UI together; do not reset the database. This SQL has **not** been
  applied to the target database by the agent. Legacy BI records remain version 0,
  read-only in this lifecycle, without status/balance backfills.

BI receipt selection, automatic completion/release and guarded reopening are
implemented by RV below. HTTP tests use transactional database substitutes, and
browser tests mock persistence: target PostgreSQL concurrency/rollout and real-data
UAT remain required.

## Receipt Vouchers (RV)

**รับชำระเงิน** opens the RV register at `/ar/receipts`, not an unpaid-invoice
list. New/view/edit routes are `/ar/receipts/new`, `/ar/receipts/:id` and
`/ar/receipts/:id/edit`; all use full pages and dd/mm/yyyy dates.

- Search one customer, add multiple confirmed new-lifecycle Invoices or a
  confirmed BI's eligible invoices. A direct Invoice receipt automatically
  links its active confirmed BI. Draft/legacy BI reservations must be resolved
  first. A changed BI link requires Draft review before confirmation.
- Enter baht per Invoice: **debt reduction = net cash + WHT + company-borne bank
  fee**. Debt 1,000 / cash 960 / WHT 30 / fee 10 closes 1,000. The API validates
  exact satang, current Invoice balance and remaining billed portion, then sums
  headers. No overpayment, advance, percentage calculation or cheque processing.
- Cash, transfer and cheque are supported. Transfer requires a bank name; its
  reference number is optional (up to 100 characters), including on confirmation.
  cheque requires bank name, cheque number and a valid cheque date (postdated
  cheques are allowed). Bank entry uses a dropdown of Thai commercial banks,
  government banks and foreign branches; saved bank names outside the list
  remain selectable when editing. Cheque number/date appear in the printed bank
  row, and the receipt summary identifies cheques separately from deposits.
  Confirmation reduces debt immediately, just like cash/transfer; the separate
  received-cheque lifecycle below adds deposit, clearance and cash-only dishonour.
  Existing cheque fields are reused without a new migration. WHT requires
  certificate number. `ar.create` manages Drafts, confirms directly and cancels
  with a reason; `ar.view` reads/prints. Draft does not change debt; confirmed RV
  cannot be edited. Legacy version 0 remains read-only and is not converted.
- Confirmed allocations fully settling a BI's **billed portion** set its
  `completedAt` while retaining `approved` status. This releases the Invoice for
  billing remaining debt. Cancellation restores cash+WHT+fee and reopens the BI,
  but is blocked if any non-cancelled BI was created after completion on any
  Invoice in the original BI. Cancel that newer BI first, subject to its guards.
  Cancellation cannot restore the same amount twice.
- Optional evidence files can be uploaded/deleted on a saved Draft's detail page.
  Both operations check `ar.create`, RV row lock/revision and Draft state,
  update revision and write audit records transactionally. Confirmed/legacy/
  cancelled RV evidence cannot be changed. Upload uses existing storage/type/
  size limits (up to 10 files per request).
- Plain-paper printing follows [ใบสำคัญรับ.pdf](../Doc/accounting/ใบสำคัญรับ.pdf):
  journal header, six-column debit/credit grid, deposit-bank row, blank signature
  boxes and Invoice/BI allocation detail. Per user confirmation, account names
  and debit/credit settlement summaries are shown, but account codes, department,
  project and signatures remain blank: **this does not post GL**. Six Invoice
  lines per A4 page; summary totals only on the final page. Final printing,
  including Ctrl+P, is blocked for unconfirmed/legacy records or text/page
  overflow. Use actual size 100%, browser headers/footers off; printer UAT remains.

Rollout: back up and review/apply SO/Invoice/BI prerequisite SQL, then
[accounting-receipts.sql](../api/scripts/sql/accounting-receipts.sql). From `api`,
run `npx prisma generate`, restart the API and deploy UI together. The additive SQL
preserves historical balances/statuses; **it has not been applied by the agent**.
Local Prisma validation/generation does not migrate the target database.

Real PostgreSQL concurrent transactions, evidence storage deployment and printer/
real-data UAT remain operator checks. CN is implemented below; refunds,
cheques, advances, GL mappings/posting, multi-step approval, notifications and
historical as-of reporting are separate processes, not silently inferred here.

## Credit Notes (CN)

Open **ลูกหนี้ / รับชำระเงิน → ใบลดหนี้** at `/ar/credit-notes`. Create/view/edit
use `/ar/credit-notes/new`, `/ar/credit-notes/:id` and
`/ar/credit-notes/:id/edit`, with full-page forms, searchable Invoice and
dd/mm/yyyy dates. No modal.

- One confirmed new-lifecycle Invoice per CN; customer/branch/address/tax and
  Invoice number/date/VAT are copied from the Invoice, not editable master data.
  The Invoice reference cannot change after saving.
- Enter multiple credit lines with description, optional item code, unit, positive
  integer quantity and credit unit price **before VAT**. These are price-credit
  descriptions, not returns or changes to original Invoice lines. No Stock,
  refunds, advance credit or GL posting occurs.
- The API computes satang totals and document-rounded VAT from the original
  Invoice's `VAT7%`/`NO_VAT`. Per-line VAT uses cumulative differences so it sums
  to the header. Confirmed non-cancelled CNs, including Legacy, consume separate
  pre-VAT, VAT and net capacities. All three must stay within the original Invoice
  and the new credit cannot exceed current outstanding. A fully paid Invoice is
  ineligible; partial payment permits only the remaining debt. Tax-cap rounding
  conflicts are rejected explicitly, not silently adjusted.
- Draft has no balance effect. `ar.create` manages Draft/confirmation/cancellation,
  `ar.view` reads/prints. Confirmation revalidates under the shared Invoice lock,
  reduces debt once and freezes the CN. Cancellation requires a reason and
  restores the exact net credit once. Revision and transactional audit protect
  all writes. Legacy version 0 remains read-only, with no historical conversion.
- Draft CN may be saved while BI is active, but confirmation is blocked until the
  non-completed BI (including Draft/Legacy) is resolved. Reverse its effective
  RVs and cancel the BI where its guards permit; CN never silently adjusts BI.
  Draft CN no longer counts as an effective credit blocking BI editing/cancel.
- Confirmed CN cannot be cancelled while a later effective RV or a newer/reused
  non-cancelled BI depends on the Invoice. RV confirmation time matters, not its
  Draft creation/document date. BI active/updated timestamps also prevent reusing
  an old Draft to bypass the dependency guard. BI creation timestamps are assigned
  after Invoice locks, avoiding PostgreSQL transaction-start timestamp ordering.
- Plain-paper output follows [ใบลดหนี้.pdf](../Doc/accounting/ใบลดหนี้.pdf):
  company Settings, customer/source/reason boxes, seven-column credit grid,
  original pre-VAT value, corrected value after cumulative CNs, this CN's
  pre-VAT/VAT/net totals and blank signatures. Prices are amounts being credited;
  the separate sample discount column shows a dash, not another deduction.
  Delivery/ownership assertions from the sample are intentionally omitted.
  Twelve lines per A4 page, final-page totals only; text/page fit guards block
  final print and Ctrl+P on overflow, Draft/cancelled/Legacy. Use 100% actual size,
  browser headers/footers off and validate against the physical printer.

Back up/review/apply SO/Invoice/BI/RV prerequisite SQL, then
[accounting-credit-notes.sql](../api/scripts/sql/accounting-credit-notes.sql).
Run `npx prisma generate` from `api`, restart the API and deploy UI together.
**The agent has not applied SQL to the shared database.** PostgreSQL concurrency,
real-data and printer UAT remain outstanding. Multi-step approval, CN attachments,
refunds/returns, GL, notifications and historical as-of reports are not in this
agreed CN phase.

## Invoice lifecycle and preprinted output

Open **ลูกหนี้ / รับชำระเงิน → ใบแจ้งหนี้ / ใบกำกับภาษี**.
`/ar/invoices` and `?tab=invoices` open the register. Create, detail and edit
are full pages at `/ar/invoices/new`, `/ar/invoices/:id` and
`/ar/invoices/:id/edit`.

- New lifecycle invoices start as Draft with zero outstanding balance.
  Users with `ar.create` can edit Drafts and eligible confirmed Invoices, confirm
  and cancel; `ar.view` is read-only.
  Confirmation records an audit event, changes status to `approved` (shown as
  confirmed) and sets outstanding to the net amount once. It does not post Stock
  or GL journals and does not run a multi-step approval chain.
- Multiple lines support integer quantities, unit, product/code or manual entry,
  description/remark, prices excluding VAT, line/document discounts in baht and
  VAT 7% / No VAT. The server recomputes amounts in satang, ignoring client totals.
  The compact item editor is shared with SO.
  Invoice forms replace the editable item-code field with the multiline description
  directly below the product selector. In both SO and Invoice, manual lines without
  a code show an automatic document-local code (`001`, `002`, …) that is saved on
  the line and printed in the existing code column. Allocation skips existing codes,
  does not create master products, and retains saved codes when copying SO to Invoice.
  Create/edit summaries show the amount before VAT after subtracting the document
  discount, followed by VAT and the net total.
- Optional SO selection initializes lines, shipping, credit, VAT and discounts
  from one non-cancelled SO. These fields, customer branch and billing details
  can be edited before saving and when reopening an editable Invoice. The API validates
  the submitted Invoice data and recomputes totals; saving never modifies the SO.
  Editable Invoices may change the customer independently of the SO, select a different SO
  or remove the reference. Choosing another SO copies its defaults again;
  removing the reference retains entered values. Customer changes refresh the
  customer defaults; branch text can be edited independently of master data.
  The copied Work Order reference can also be changed or removed while editable.
  Only one non-cancelled Invoice may reference a given SO, including
  existing legacy links. Cancelled invoices release the SO for a new invoice.
  Changes retain the Invoice number and audit history; cancelled and
  legacy invoices remain read-only. Selecting a source while editing excludes
  that Invoice's own reservation but not any other live Invoice.
- Confirmed invoices can be edited only without non-cancelled BI/RV/CN references;
  cancelled references are allowed. Saves retain confirmed status/date, recompute
  positive totals and outstanding debt, and audit the changes atomically.
  Cancellation requires a reason, rejects
  active BI/RV/CN dependencies or an inconsistent remaining balance, and leaves
  the document/history intact with zero outstanding. Invoice writes, BI, RV and CN
  serialize on the same invoice row; SO selection serializes with SO edits/cancel.
- New Drafts cannot be billed, received against or credited, including direct API
  requests. The unpaid lookup excludes them. These guards do not complete the
  remaining BI/RV/CN screens, WHT/fee rules or reversal workflows.
- `lifecycleVersion = 0` identifies existing records. Their statuses and balances
  are not rewritten; they are read-only in the new lifecycle. Existing non-cancelled
  legacy documents retain their previous downstream eligibility until reviewed
  under a separate reconciliation/migration procedure.
- Confirmed new invoices print **data only** onto preprinted stationery using
  the field geometry from `Doc/accounting/invoice.pdf`. The user confirmed that
  stationery despite its printed RECEIPT heading. No logo, form title, table
  borders, payment-method entries, receipt signatures or payment acknowledgement
  are generated. Preview is intentionally mostly blank. Totals appear on the
  final page only; oversized rows continue without repeating quantities/money.
  Printing is blocked for Draft/cancelled/legacy documents and for header data
  which cannot fit even after bounded font reduction.
  Use A4 portrait, actual size 100%, disable browser headers/footers, and calibrate
  on the actual printer/stationery before issuing documents. A browser PDF check
  is not physical-printer certification.

Before deployment, back up and have an operator review/apply
`api/scripts/sql/accounting-invoices.sql` alongside the earlier SO PDF schema
rollout. It adds lifecycle/snapshot/line columns and a partial source uniqueness
index; there is no historical balance/status update. Then run Prisma generate
in `api` and restart API/update UI together. Do not reset a shared database.
The agent has validated/generated the client locally but **has not applied this
SQL to the target database**. Avoid mixed old/new API instances during rollout.

Validation includes real Express HTTP handlers with an in-memory transactional
test substitute and browser flows with mocked persistence. PostgreSQL lock/
concurrency tests, legacy reconciliation and target-database/printer UAT remain.

## Provisional Delivery Orders (SO) — Draft phase

Open **ลูกหนี้ / รับชำระเงิน → ใบส่งของชั่วคราว**. Existing
`/ar/invoices?tab=so` links display the new SO list; `/ar/delivery-orders`
also opens it directly. New, detail/print and edit pages are
`/ar/delivery-orders/new`, `/ar/delivery-orders/:id` and
`/ar/delivery-orders/:id/edit`. The SO sidebar entry remains active on each route.

- Create and edit Drafts with multiple lines, active Accounting products or
  manually entered item codes/descriptions, positive integer quantities (step 1),
  units, unit prices, line discounts in baht and line/document remarks. Customer
  and document date are required, as are each line's description, quantity and unit.
  Items are edited in a compact table with product/code, quantity, unit, price,
  discount and live amount columns. Each item's multiline description and remark
  sit underneath its main row rather than occupying a separate column.
  Add-row buttons are available above and below the table; at least one row must
  remain. Small screens stack fields with labels, without horizontal scrolling.
- Select a customer/branch and shipping address from Accounting master data;
  shipping address and receiver can be entered on the document. Optional Work
  Orders are searched by number/project and referenced only, without copying
  their lines or changing Sales records.
  Customer and Work Order each use one searchable dropdown: open the field,
  type a code/name or WO number/project, then click a result or use arrow keys
  and Enter. Escape or leaving the field discards the search without changing
  the selection. Choose **ไม่อ้างอิง WO** to clear the optional reference.
  WO searches show loading/error/empty states and retain the selected label
  even when it is not in the current search results. Customer selection still
  fills the existing branch/address, contact, credit and VAT defaults.
- **No SO confirmation/approval or Stock posting is enabled in this phase.**
  Creating, editing, printing or cancelling SO does not change Stock.
- `ar.view` permits list/detail/print. `ar.create` additionally permits creation,
  Draft editing and cancellation; SO PUT uses this existing permission rather
  than introducing an unapproved AR role action. Read-only users cannot write.
- Cancellation requires a reason and preserves an audit trail. Editing and
  cancellation are blocked if any non-cancelled Invoice references the SO.
  Cancelled SOs are read-only and cannot be used by the Invoice create API.
  Edit requests require the loaded `updatedAt` to prevent overwriting a newer
  revision. SO edits/cancellation and Invoice creation lock the same SO row.
- The A4 print layout follows
  [ใบส่งของชั่วคราว.pdf](../Doc/accounting/ใบส่งของชั่วคราว.pdf):
  **TEMPORARY INVOICE**, company header from Settings (no added logo), number/date
  box beside the customer address/phone/fax, four delivery columns
  (code, description, quantity and unit) and three signature boxes. Preview,
  print and Save PDF omit unit prices, discounts, line amounts, VAT amounts and
  document totals entirely; monetary fields remain saved/editable for Invoice use.
  The sender's box shows the creator's name and the document date, matching the
  header in Buddhist-year format; recipient and authorized-person signatures
  and dates remain blank. Status
  and the no-Stock notice appear in remarks, not as an approval claim.
  The number/date box replaces the former right-hand reservation/delivery/credit/
  billing-conditions block and no longer appears beside the title. Delivery date
  and credit days remain saved/editable in the form but are not printed.
  Existing optional WO/receiver
  information is retained in remarks. Print/Save PDF uses the browser dialog.
  Standard multi-page documents repeat the header and show page numbers, without
  monetary values on any page.
- Prices exclude VAT. Each line amount is quantity × unit price minus line
  discount; **รวมเงิน** sums those net line amounts. The document discount in baht
  is then deducted before calculating 7% VAT (or No VAT). API calculations use
  integer satang and ignore client-supplied totals. Price/discount inputs allow
  at most two decimal places, cannot be negative or exceed their applicable
  gross/net base, and totals must fit the existing Decimal(12,2) range.
- Product selection initially fills code/unit/price; customer/branch selection
  fills phone/fax, and customer selection fills credit/VAT defaults. These
  document fields remain editable in Draft, are saved and are not replaced from
  today's master when reopening an existing document. These SO amounts do not
  create receivables or alter the future Invoice workflow.

API routes: `GET/POST /api/ar/delivery-orders`,
`GET/PUT /api/ar/delivery-orders/:id`,
`POST /api/ar/delivery-orders/:id/cancel` with `{ "reason": "..." }`,
and `GET /api/ar/delivery-orders/work-orders?q=...` for the create-permission
lookup. Existing optional paginated SO list responses remain supported.

The PDF-field extension requires
[`api/scripts/sql/accounting-delivery-orders.sql`](../api/scripts/sql/accounting-delivery-orders.sql).
Back up the target database, review and apply that additive, transaction-wrapped,
re-runnable script before running this API. It adds monetary/header fields to
existing SO/line tables only; **no shared database migration is applied by the
assistant**. Existing documents retain zero monetary values and credit default
30; historical prices and contact information are not inferred from today's
master. Review existing Drafts before using their saved amounts for Invoices.
After rollout, stop the API, run `npx prisma generate` from `api/`, restart the
API, and rebuild/restart the UI. Do not use `prisma db push`, reset the database
or deploy unrelated migrations to install these fields.
The previously required Accounting master/audit schema must already be present.
HTTP tests use real Express/auth/permission handlers with an isolated in-memory
database substitute; production PostgreSQL locking and target-database UAT still
need verification. Invoice line import/partial invoicing is the next process,
not part of this Draft batch.

## Accounting report reconciliation and export

The Reports page supports an Aging reference date, source-document date ranges
for SO/PO reconciliation, document/partner searches and reconciliation-state
filters. CSV and print/PDF use exactly the displayed filtered rows, include the
applied dates and report warnings, and are disabled while loading or after an
error. Printing uses the local Sale body font and repeating table headers.

- **PO → GR:** compare quantities separately per PO line/unit. Only approved GR
  counts as received; pending, cancelled and draft GR do not make a PO complete.
  Display not-received, partial, complete, source-cancelled and review-required
  states, approved/pending/cancelled GR numbers and per-line ordered, received,
  pending and remaining quantities. Legacy/orphan mappings, missing lines and
  overreceipts require explicit data review instead of a successful match.
- **SO → Invoice:** managed draft/pending/returned/rejected/cancelled Invoices
  do not count as posted invoices. Pending Invoice numbers are displayed
  separately. Existing posted legacy pending Invoices retain their behavior.
- **AR Aging:** exclude managed pending and future-dated Invoices; display five
  distinct buckets (current, 1–30, 31–60, 61–90, over 90). This ages the
  **current outstanding balance** against the selected reference date, not a
  reconstruction of historical balances.
- **AP Aging:** confirmed supplier bills establish debt; age their actual
  outstanding balances against the editable due date. Only effective
  settlements backed by currently paid, non-reversed PVs reduce debt, and
  vouchers paid after the reference date are excluded. Later cancellation or
  reversal still affects older reference dates: this is explicitly warned,
  not a fully reconstructed historical ledger.
- **PO commitments:** the old PO-date Aging logic is retained separately at
  `/api/accounting-reports/ap/po-commitment` and its own report tab. It remains
  explicitly labelled PO commitment, not outstanding supplier debt.

All four endpoints enforce live `reports.view` Accounting permission. Sale
export roles are not required to view Accounting reports. Date filters reject
invalid calendars, repeated parameters and reversed ranges. Reconciliation
uses current document states; a source-date range is not a historical cutoff
for downstream approvals or cancellation.

## Supplier invoice / tax-invoice register

Open **เจ้าหนี้ / ค่าใช้จ่าย → ใบแจ้งหนี้ผู้ขาย** (`/ap/vouchers?tab=bills`).
Supplier bills start as Draft; only confirmation establishes AP debt.
`ap.create` creates, `ap.update` edits Drafts/changes due dates, `ap.approve`
confirms, `ap.pay` allocates paid PVs, and `ap.cancel` cancels. The creator cannot
confirm their own bill, including admin. This new register has a separate
single-step confirmation lifecycle; it is not silently added to the eleven-type
configurable approval chain.

The server calculates exact-satang totals and VAT and snapshots the supplier,
tax identity, invoice references and dates. Duplicate supplier/tax invoice
numbers are checked transactionally and protected by database uniqueness.
The default due date is supplier invoice date plus credit term; manual due-date
changes require a reason. All mutations are revisioned and audited.

Settlement allocates an existing paid new-lifecycle PV from the same supplier,
not a new cash payment. A bill cannot be over-settled or a PV reused above its
capacity. Capacity includes net payment plus WHT; retention remains owed.
Cancelled/reversed PVs cease to settle the bill, restore outstanding debt and
are flagged for review. Settlement voids retain history and require payment
and cancellation permissions. No GL posting occurs.

Review/back up before applying the additive `20261101020000_supplier_bills`
Prisma migration; regenerate the Prisma client and deploy API/UI together.
No live migration or deployment has been performed by the assistant.

## GL configuration skeleton

Admin can prepare account-role mappings, fiscal-year start month and policy
notes at `/settings/gl` (`/api/accounting-gl`). Only active detail accounts are
accepted; updates require the current revision and an atomic audit write.
Disabled/deleted mapped accounts must be reviewed rather than silently replaced.

**Automatic posting and period closing remain disabled.** Saving mappings never
creates journals or changes balances; attempts to enable either return HTTP 409.
Accounting must confirm tax/posting/closing policies and opening balances before
those workflows are enabled. Review the additive
`20261101010000_accounting_gl_configuration` migration before deployment.

## Accounting in-app notifications

`/notifications` displays current-step approval requests and creator outcome
notifications for managed Accounting approval cycles. It uses a separate
Accounting notification table and never sends Email or LINE or mixes Sale
messages. Notifications are created in the same document/audit transaction,
deduplicated by audit event and recipient, and roll back when insertion fails.
Current-step recipients reuse the approval engine's live eligibility checks.
There is no synthetic backfill for old unmanaged pending documents.

Lists/read actions enforce the current owner and live AR/AP/Inventory view
permission. Unread counts include all eligible messages, not just the displayed
page; pagination, per-message/read-all actions, focus refresh and visible-page
minute refresh are provided. Failures are shown explicitly. Notification text
records the event at the time; opening the document shows its current state.
The additive `20261101030000_accounting_notifications` migration is required.

## Date format

Accounting dates use `dd/mm/yyyy` with Gregorian years and the Asia/Bangkok
timezone, including PO printouts, lists and reports. Date fields accept this
format, validate actual calendar dates, and retain ISO `yyyy-mm-dd` values for
API requests and due-date calculations. Inventory timestamps retain their time
alongside the formatted date. This does not change the Sales UI.

## Checks

```powershell
npm ci
npm test
npm run lint
npm run build
```

Like the Sales UI, builds run TypeScript checking but lint runs separately.
Existing lint errors in transaction pages and the API client are not suppressed by
the lint command. The test suite covers access policy, React rendering, and
Tailwind layout utilities.

Accounting authorization tests are included in `npm --prefix api test`.

## Coolify install troubleshooting

Keep the install command as `npm ci` and commit `package-lock.json` alongside any
dependency changes. The lockfile includes the optional `@emnapi/runtime` peer
required by npm 10's clean-install validation; npm 11 may accept a lockfile without
that entry even though npm 10 rejects it.

If Coolify reports `Missing: @emnapi/runtime ... from lock file`, deploy the commit
with the repaired lockfile rather than replacing `npm ci` with `npm install`.
Node engine warnings are separate: some transitive tooling requires Node 22.13+
on the Node 22 line, so use a compatible build image instead of Node 22.11.
## Admin Accounting logs

Admin can open **บันทึกกิจกรรม Accounting** from the sidebar at `/settings/logs`.
Like Sale, the menu separates document Audit Log from API Activity Log. Both are
read-only and enforce admin access on the server, including direct API requests.

Document history includes existing Accounting document/master/config events,
actor, action, reason, changed fields and masked before/after snapshots.
Filter by document type, action, document number/ID/reason, actor and Thai dates.
Activity shows Accounting resource API paths, method, HTTP status, duration,
request ID and recorded error summary; it supports actor/path/date/method/status
filters. Both lists paginate and display Bangkok time. Failed loads explicitly
hide stale results and offer reload.

No new log tables or migration are needed. Existing records are reused; missing
historical events are not fabricated. Activity is scoped by API resource rather
than the browser application: shared Accounting master endpoints can be called
from Sale as well. Shared login/upload/general Sale endpoints are not included.
The existing best-effort Activity logger is diagnostic, not a guaranteed
transactional audit trail. This menu does not change document/approval behavior.

## Received cheques (AR / RV)

`/ar/receipts/cheques` is the received-cheque register; issued cheques remain in AP / CQ.
Only new-lifecycle cheque RVs finally confirmed after the received-cheque feature can
deposit, clear or dishonour; pending approvals and older RVs without cheque state are read-only.
Final confirmation settles net cheque cash + WHT + company bank fee immediately.
Deposit/clear do not settle twice. Dishonour restores **only net cheque cash**, per allocation
in exact satang; WHT and company bank fee continue settling debt. Cancelling a dishonoured
RV subsequently restores only the still-settled WHT/fee, never the cheque cash again.

Deposit requires an effective date, destination bank/account and deposit reference.
Clear follows deposit; dishonour is allowed from received/deposited, requires date/reason,
and re-evaluates completion of the original BI. Each transition uses `ar.create`, a
fresh RV revision and immutable audit snapshots under document/Invoice/BI locks.
Uncleared cheques block new BI and CN confirmation on their invoices. Later active BI
blocks unsafe reversal; retained settlements keep the RV approved and prevent orphaning
Invoice cancellation until the RV is cancelled. Clearing is terminal for cheque stages.

Migration `20261101040000_received_cheques` is additive and not applied by this change.
Existing confirmed RVs are not backfilled; operator review is needed for historical adoption.
No Invoice stationery, numbering, stock or GL posting is changed; approval rollout is unchanged.

## Inventory transfers, thresholds and Moving Average

Open `/inventory/transfers` for warehouse transfers and `/inventory/costs` for
verified cost initialization and per-product/warehouse low-stock thresholds.
Both are linked from the inventory page. These additional workflows use their
own single-step approval, not the eleven-type configurable approval chain.

- Draft transfers do not post or reserve stock. Submission reserves source stock;
  return/reject/cancel releases the reservation. Independent approval posts the
  two warehouse movements and their costs atomically. Creators, including admin,
  cannot self-approve. Revisions and request keys protect against stale/replayed
  writes; insufficient available stock cannot consume other reservations.
- Costs use exact decimal Moving Average per product/warehouse. Transfers carry
  source cost. GR costs must explicitly include net price after discount,
  exclude VAT and include reviewed allocated freight/capitalizable expenses,
  with evidence. IS uses posted average cost; SR restores the issue's recorded
  cost, including cumulative rounding residuals instead of current master prices.
- Existing unknown stock remains **unvalued**, not zero or today's master price.
  Start a cost basis only by submitting Accounting-verified current quantity,
  total value and evidence for independent approval. The quantity/revision must
  still match at approval. This establishes a current basis without rewriting
  historical movements.
- Backdated valued posting and reversal of a nonlatest valued movement are
  explicitly rejected; historical cost recomputation/revaluation is not
  implemented. Cancelling an approved transfer requires physical return
  confirmation, available destination stock and reversible cost provenance.
- Low-stock warnings compare available quantity against an explicit threshold.
  Clearing the threshold disables that pair's warning; unknown costs are
  displayed separately from known valuation.

The additive `20261031190000_inventory_cost_transfers` migration must be reviewed
with the existing opening-balance and approval prerequisites before deployment.
No migration or production deployment was performed. Full regression/build
checks do not certify PostgreSQL concurrency or actual printer calibration.

### Current validation boundary

Combined API and Accounting UI regression tests, production build, Prisma
validation/generation and changed API syntax checks pass. The shared API client
still has seven pre-existing `no-explicit-any` lint errors; all other changed
Accounting TypeScript files pass targeted lint. Approval rollout remains disabled
until real PostgreSQL/storage/role UAT. Automatic GL posting and period closing
remain disabled pending Accounting policy and validation.