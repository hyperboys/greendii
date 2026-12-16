# GreenDii — Sales Workflow System

ระบบ Sales Workflow สำหรับ GreenDii  
**Quotation → Work Order → Hand Over Job → Purchase Request**

---

## Project Structure

```
Greendii/
├── api/                    # Backend (Node.js + Express + Prisma)
│   ├── prisma/
│   │   ├── schema.prisma   # Database schema
│   │   └── seed.js         # Seed data
│   ├── src/
│   │   ├── index.js        # Express app entry
│   │   ├── lib/prisma.js   # Prisma client singleton
│   │   ├── middleware/
│   │   │   ├── auth.js     # JWT authentication
│   │   │   └── errorHandler.js
│   │   └── routes/
│   │       ├── auth.js
│   │       ├── users.js
│   │       ├── customers.js
│   │       ├── products.js
│   │       ├── units.js
│   │       ├── quotations.js
│   │       ├── workorders.js
│   │       ├── handovers.js
│   │       ├── pr.js
│   │       ├── approvals.js
│   │       ├── reports.js
│   │       └── upload.js
│   ├── package.json
│   └── .env.example
│
├── ui/                     # Frontend
│   ├── app.html            # Main SPA (converted from demo.html)
│   ├── index.html          # Landing/overview page
│   └── js/
│       └── api-client.js   # window.GD — replaces localStorage
│
├── doc/
│   └── swagger.yaml        # OpenAPI 3.0 spec
│
└── Doc/                    # Original design documents
    └── function-summary.html
```

---

## Quick Start

### Work Order read filter

The Work Orders list includes “ทั้งหมด” (default), “ยังไม่ได้เปิดอ่าน” and
“อ่านแล้ว”. Read status is tracked per user. This filter combines with search,
document status and Sale filters before pagination; “ล้าง” resets it to “ทั้งหมด”.
The API accepts `GET /api/workorders?isRead=true` or `isRead=false`; omitting
`isRead` preserves the unfiltered list.

### Email SMTP fallback (Resend to Gmail)

WO emails and email notifications share the same SMTP sender. Keep the existing
`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM`
settings pointed at Resend. Add the following API environment variables to
enable Gmail fallback, then restart/redeploy the API:

```env
SMTP_FALLBACK_HOST=smtp.gmail.com
SMTP_FALLBACK_PORT=587
SMTP_FALLBACK_SECURE=false
SMTP_FALLBACK_USER=your-account@gmail.com
SMTP_FALLBACK_PASS=your-google-app-password
SMTP_FALLBACK_FROM=your-account@gmail.com
```

Use a Google App Password, not the Gmail sign-in password. Two-step verification
and account policy support for App Passwords are required. Store credentials in
deployment secrets, never source control. The fallback From address must be the
Gmail account or an authorized sender alias; if omitted, it defaults to
`SMTP_FALLBACK_USER`. Reply-To retains the original sender unless already set.

Each message tries primary SMTP first. Only an explicit SMTP rejection indicating
a daily/monthly sending quota or an exceeded sending quota/limit triggers one
fallback attempt. Timeouts, authentication errors, invalid recipients,
recipient mailbox quotas and generic rate-limit errors do not trigger fallback.
If Gmail also fails, normal failure handling applies (WO Email Log records a
failed send). Gmail has its own sending limits. Leaving `SMTP_FALLBACK_HOST`
unset disables fallback and preserves primary-only behavior. No database
migration is needed.

### Inserting Sale notes and detail lines

Quotation create/edit and Work Order forms have a **+** button beside each note
and detail line. It inserts a blank entry immediately after that entry, keeping
the following entries, their colors, and section order intact. Existing
**เพิ่มหมายเหตุ** and **เพิ่มบรรทัด** buttons still append to the end of their section.

### PR Type viewers

In **PR Types**, create or edit a type and select individual users under
**ผู้มีสิทธิ์ดู PR (รายบุคคล)**. Selected users can list, open and print all PRs
of that type across approval stages and statuses, including existing documents.
They also see the Purchase Request menu regardless of their role's PR menu setting.
This grants read access only; existing approval, edit, attachment and other action
permissions remain unchanged. Removing a user revokes this extra access immediately
on subsequent API requests; owner/approver permissions still apply. Deactivating a
type does not revoke access to its existing documents.

Before deploying this feature, apply
[pr-type-viewers.sql](api/scripts/sql/pr-type-viewers.sql) through the normal
database deployment process, run `npm run db:generate` from `api`, and restart the
API. The additive, re-runnable SQL defaults existing types to no extra viewers.
No database schema changes are applied automatically by the application.

### Commission cover sheet fields

Open a Commission request in **DRAFT** or **RETURNED** as its Sale owner to
enter free text under **Commission Sale - ใช้บัตรประชาชน**,
**Commission Customer - ใช้บัตรประชาชน**, and **หมายเหตุ**.
Click **บันทึกข้อมูลใบปะหน้า** before previewing, printing or submitting.
These optional fields appear in the payment summary on the cover sheet in
both preview and PDF. They do not change commission calculations or WO notes.

Before deploying, back up the database and apply
[the additive cover fields migration](api/prisma/migrations/20261203000000_commission_cover_fields/migration.sql)
through the normal database deployment process, run `npm run db:generate` from
`api`, and restart the API. Existing requests keep blank values. The application
does not apply schema changes automatically.

### Commission approval schema patch

The Approval Flow page groups Commission with the Quotation, Work Order and
Handover flow cards. Commission has its own ordered role chips, drag/arrow
reordering and OR-role selection. Use **บันทึก Commission** for this card;
the general Save/Reset controls and step-to-role mapping do not change its flow.

`npm run db:generate` regenerates Prisma Client; it does not change the database.
If Commission tables were created using the earlier SQL and `/commissions/pending`
reports a missing `approval_flow_snapshot` column, back up the database and apply
the [additive approval configuration patch](api/prisma/migrations/20261129000000_commission_approval_configuration/migration.sql)
to the same database/schema used by the API. Do not rerun the original Commission
creation script against existing tables.

The patch is transactional and re-runnable. It adds the two approval fields and
the configuration table, preserves existing configuration/snapshots, and assigns
the original Marketing OR roles (`sale_mgr`, `admin_mgr`) then Director flow to
previously submitted documents without a snapshot. Backfilled documents increment
`row_version`; refresh any open document before approving. Amounts and statuses
remain unchanged. Restart the API and reload the UI after applying the patch.
Direct SQL execution does not register a Prisma migration; reconcile migration
history separately before switching to `prisma migrate deploy`.

### Commission Work editing and invoice attachments

Expand a Work row in a Commission request to enter Customer Commission and
upload or remove that Work's invoice files (PDF/JPG/PNG). These actions stay
inline without modal dialogs and are editable by the owner in DRAFT/RETURNED.
Invoice removal uses an inline confirmation. Save pending Work changes before
printing, submitting, refreshing WO amounts, or managing other attachments.

Customer Commission appears per Work and as a separate cover-column total.
It does not change Sale commission, reserved amounts, the request total, or
payment amounts. Invoice files belong to the Work line in this request, not
to accounting invoices or other Commission requests. Refreshing WO amounts
preserves these manual amounts and attachments for retained Work lines.

The Commission PDF prints the cover, then for each Work its Commission Request
Form followed by the WO's PO attachments, linked quotations (QO), Work Order
form and MIN attachments. ID cards are appended after all work orders, with
`Sale ID Card` or `Customer ID Card` above each card image. PDF files are
appended page by page and JPG/PNG files get one page each; other file types,
unreadable files and quotations the printing user cannot read are skipped.
The on-screen preview shows only the cover and forms.

Before deploying, back up the database and apply
[the Work invoice migration](api/prisma/migrations/20261203010000_commission_work_invoice/migration.sql)
through the normal database deployment process. Stop the API, run
`npm run db:generate` from `api`, and restart it. No schema changes are applied
automatically by the application.

### Accounting customer and supplier pages

In Accounting, open Master Data and select Customers or Suppliers. Add, View,
and Edit open full-page forms rather than dialogs. Use Back to List to return
to the same master-data tab after viewing or saving.

- Customers: `/master/customers/new`, `/master/customers/<id>`, `/master/customers/<id>/edit`
- Suppliers: `/master/suppliers/new`, `/master/suppliers/<id>`, `/master/suppliers/<id>/edit`

These pages use the existing Accounting master-data permissions and APIs.

### Contractor installment payments

Create and approve PS in Sale under **ใบเบิกจ่ายผู้รับเหมา (PS)**. Configure
its own ordered chain in Sale's Approval Flow before submitting. Accounting
continues to create PV from fully approved PS. See the [PS setup and rollout
notes](./accounting-ui/README.md#contractor-payment-requests-ps).

### Sales UI deployment (Coolify)

Sales imports shared components from `accounting-ui/src`, so a Nixpacks build
with `/ui` as its base directory cannot compile the PS page. For the Sales
application only, select **Dockerfile**, set **Base Directory** to `/`,
**Dockerfile Location** to `/ui/Dockerfile`, and **Ports Exposes** to `3000`.
Keep `NEXT_PUBLIC_API_URL` (including `/api`) available at build time and
runtime. If configured, also expose `NEXT_PUBLIC_SALE_UI_URL` at build time.
Redeploy after saving. Include both `ui/**` and `accounting-ui/src/**` if
using watch paths.

### Accounting loading performance

Accounting resource gates and nested API routers share a successful authentication
only within the same HTTP request, avoiding a duplicate user lookup. Each new
request still validates its token and reads the current active user; no user or
permission cache is shared across requests.

PO edit/view and Invoice form pages load independent document and reference
requests concurrently. Loading and error states still prevent using incomplete
forms. The Invoice form requests SO/WO references once (not again when loading
finishes), and the customer lookup omits Sale relations that AR forms do not use.

The Accounting shell caches the last `/api/accounting-access/me` result in
`localStorage` (`gd_accounting_access`, bound to the current session token) so
pages start loading data without waiting for `/me`. `/me` still revalidates on
every navigation and window focus, failures clear the cache, logout removes it,
and the API enforces permissions on every request regardless of the cache. To compare Accounting with Sales, use production builds (`npm run build`,
then `npm start` in each UI) and compare the same document operations and data
volumes in the browser Network panel. Development route compilation is not a
representative production latency measurement.

The API gzips responses (`compression` middleware), because Nginx does not
compress `application/json` by default; the Accounting customer master list
shrinks from about 1.1 MB to about 115 KB.

### Accounting audit snapshots

Audit snapshots serialize Prisma Decimal amounts as strings (without losing
precision) and dates as ISO strings before storing JSON. Sensitive fields remain
masked, including nested customer and item data. Audit write failures still abort
the document transaction; they are not ignored.

Run the audit regression tests from `api` with
`node --test test/auditTrail.test.js`.

### Supplier CSV Import

Run from `api` in PowerShell. The default is an **offline dry-run**: no database
connection, schema changes, or inserts. It accepts the 20-column Supplier report,
including group headers and summary rows.

```powershell
npm run db:import:suppliers:dry
# Optional JSON report (new file only; contains supplier/contact data).
npm run db:import:suppliers:dry -- --report="D:\reports\supplier-preview.json"
# Optional read-only database code collision check; never inserts or updates.
npm run db:import:suppliers:dry -- --check-db
```

Import preserves original string codes (including leading zeros), names, addresses,
contacts, phones, fax, group code/name, and credit limits. `None` is preserved as a
literal group code with a null group name. Groups `002` and `003` keep their leading
zeros. Equal names with different codes remain separate suppliers. Empty credit
limits stay null, not zero; monetary limits are never used as payment days.

The CSV has no explicit branch, VAT, payment days, or supplier type. The preview
reports the existing system defaults: head office, `VAT7%`, 30 days, `domestic`,
and active. **Review these assumptions before applying**, especially for individuals
and branch suppliers. Tax IDs, email and bank details are not inferred.

Only after approval, back up the database and apply
[supplier-import-support.sql](api/scripts/sql/supplier-import-support.sql) using
the normal database deployment process. This additive, re-runnable SQL adds `fax`,
`group_code`, `group_name`, and `credit_limit DECIMAL(14,2)` without changing existing
rows. Regenerate the client, then explicitly confirm the import:

```powershell
npm run db:generate
npm run db:import:suppliers:apply -- --confirm=IMPORT_SUPPLIERS
```

The apply command does not deploy schema changes automatically. It checks schema
and client compatibility, then inserts in one serializable transaction with audit
logs. Existing codes, including inactive suppliers, are skipped without updates.
Any insert, concurrent conflict, or audit error aborts the transaction; review and
rerun rather than overwriting existing suppliers. Use `--file=...` for a different
input and `--performed-by=...` to attribute imports to an operator.

Supplier GET endpoints return the new stored fields. The current master-data form
does not provide editors for them; this import does not add a CSV-upload UI.

### 1. Database Setup

```bash
# Install PostgreSQL 15 (if not installed)
# Create database
psql -U postgres -c "CREATE USER greendii_app WITH PASSWORD 'your_password';"
psql -U postgres -c "CREATE DATABASE greendii_production OWNER greendii_app;"
```

### 2. API Setup

```bash
cd api

# Install dependencies
npm install

# Copy environment file
cp .env.example .env
# Edit .env — set DATABASE_URL and JWT_SECRET

# Generate Prisma client
npm run db:generate

# Run migrations
npm run db:migrate

# Seed initial data
npm run db:seed

# Start development server
npm run dev
```

API will be available at: `http://localhost:4000`  
Swagger UI at: `http://localhost:4000/docs`

The API always loads `api/.env`, regardless of the working directory used to
launch it. Existing process environment variables take precedence. Restart the
API after editing this file. Startup stops with a configuration error if
`DATABASE_URL` is missing or blank.

For local development against an existing server database, set its real
PostgreSQL connection string in `api/.env`; masked example values are not usable.
Do not run migration, reset, or seed commands against that database as part of
troubleshooting login configuration.

Run the environment regression tests from `api` with
`node --test test/environment.test.js`.

### 3. UI Setup

The UI is plain HTML/JS — no build step required.

```bash
# Option A: VS Code Live Server (recommended for dev)
# Right-click ui/app.html → Open with Live Server

# Option B: Python simple server
cd ui
python -m http.server 3000

# Option C: Nginx/Apache for production
```

Set the API base URL in `ui/app.html`:
```html
<script>
  window.API_BASE = 'http://localhost:4000/api'; // or your production URL
</script>
<script src="js/api-client.js"></script>
```

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/login` | Login → returns JWT token |
| GET  | `/api/auth/me` | Get current user |
| GET  | `/api/users` | List users |
| POST | `/api/users` | Create user (admin only) |
| GET  | `/api/customers` | List customers |
| POST | `/api/customers` | Create customer |
| GET  | `/api/products` | List products |
| POST | `/api/products` | Create product |
| GET  | `/api/units` | List units |
| GET  | `/api/quotations` | List quotations |
| POST | `/api/quotations` | Create quotation |
| POST | `/api/quotations/:id/submit` | Submit for approval |
| POST | `/api/quotations/:id/approve` | Approve |
| POST | `/api/quotations/:id/reject` | Reject |
| GET  | `/api/workorders` | List work orders |
| POST | `/api/workorders` | Create work order |
| GET  | `/api/handovers` | List hand over jobs |
| POST | `/api/handovers` | Create hand over job |
| GET  | `/api/pr` | List purchase requests |
| POST | `/api/pr` | Create purchase request |
| GET  | `/api/approvals/pending` | My pending items |
| GET  | `/api/reports/overview` | Dashboard stats |
| GET  | `/api/reports/sales` | Sales by customer |
| POST | `/api/upload` | Upload files |

Full documentation: **http://localhost:4000/docs** (Swagger UI)

---

## User Roles & Approval Flow

| Step | Role | Label |
|------|------|-------|
| 1 | `sales` | เซลล์คนที่ 1 |
| 2 | `sales2` | เซลล์คนที่ 2 |
| 3 | `sale_mgr` | Sales Manager |
| 4 | `admin_mgr` | Admin Manager |
| 5 | `project_mgr` | Project Manager |
| 6 | `director` | Managing Director |
| 7 | `procurement` | Procurement |
| 8 | `factory` | ทีมโรงงาน (Work Order only) |

---

### Work Order editing and preview

- Work Order schedule dates use Asia/Bangkok in the list, detail, preview, and edit form. Opening and saving an unchanged date must preserve the same calendar day, including when creating a revision.
- The item note metadata (`__WO_NOTE_META__`) stores `detailBeforeNote`. Saving must preserve this flag, even before a note is added, so preview/print keeps the same detail/note order as the editor.
- Run the focused regression checks with `node --test ui\test\workorders.test.cjs` from the repository root.

## Default Users (after seed)

| Username | Password | Role |
|----------|----------|------|
| somchai | 1234 | sales |
| somsri | 1234 | sales2 |
| manager_sale | 1234 | sale_mgr |
| manager_admin | 1234 | admin_mgr |
| manager_project | 1234 | project_mgr |
| director | 1234 | director |
| procurement | 1234 | procurement |
| factory | 1234 | factory |

---

## Environment Variables

```env
DATABASE_URL="postgresql://greendii_app:PASSWORD@localhost:5432/greendii_production"
JWT_SECRET="long-random-secret-here"
JWT_EXPIRES_IN="8h"
PORT=4000
NODE_ENV=development
CORS_ORIGIN=http://localhost:3000
```

---

## Production Deployment

See `DATABASE-SERVER-GUIDE.md` for server setup and PostgreSQL configuration.

Recommended stack:
- **App Server**: Vultr/Hetzner VPS + PM2 + Nginx
- **DB Server**: Separate PostgreSQL 15 server
- **Process Manager**: `pm2 start src/index.js --name greendii-api`
