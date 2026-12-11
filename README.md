# E-Signature Portal

Electronic signature portal for **ZF El Salto**. It replaces hand-signed paper approvals with signed, sealed and verifiable PDFs.

## Overview

At the plant, documents that need approval (position changes, audit reports, tooling releases…) were printed and signed by hand. Someone had to find each signer in person, and nothing recorded who signed, when or with which position. This portal moves that process online and makes every signature traceable and verifiable.

Documents (PDF or DOCX) are uploaded in the portal or sent by other plant apps through an API. The portal decides who signs from its own signature roles. Each signer confirms with **Z + PIN + a one-time code sent by Microsoft Teams**. The system then stamps a **QR code and the signer's saved signature** where the document marks it, and seals each new version (PAdES). Every action goes to an append-only, hash-chained audit log. Scanning a QR opens a public verification page on the plant network.

### How it works

1. **Upload.** A user uploads a PDF or DOCX (up to 25 MB / 100 pages), or another app sends it through the API. The document marks each signature place with a tag such as `{{firma:gerente_calidad}}` or `{{firma:@manager}}`.
2. **Prepare.** The worker converts DOCX to PDF, finds the tags, hides them and seals version 1. Tags name **roles**, not people. The portal resolves each role to its current holder, or to the substitute while a delegation is active. `@manager` resolves to the requester's direct manager. If the document has no tags, the requester places the signature boxes by hand.
3. **Request.** The requester reviews who will sign and sends the request. Each signer gets a Teams message, and reminders follow until the document expires (15 days by default).
4. **Sign.** The signer opens **Por firmar**, reads the consent text, enters their PIN and the Teams code. Several documents can be signed together. The worker stamps the QR code + signature image and seals the result as a **new version**. Earlier versions are never modified.
5. **Complete.** When the last signature is in, the requester is notified and the final PDF can be downloaded. Calling apps receive a webhook.
6. **Verify.** Anyone on the plant network can scan a QR code to see who signed, with which position and when. They can also check that a PDF file matches a registered version. The file is hashed in the browser and never uploaded.

### Who uses it

| User | What they do |
| --- | --- |
| Employee | Signs assigned documents, uploads documents, tracks their own documents |
| Requester | Uploads a document, chooses who signs, follows progress, cancels if needed |
| Administrator | Manages users, signature roles, catalogs and connected apps; approves deletions; reviews the audit log |
| Plant app | Creates documents and downloads signed results through the API |
| Anyone on the plant network | Verifies a signature from its QR code |

### Integrity and traceability

- Every signature records the signer, their position at signing time, date and time, the version it created and that version's SHA-256 hash.
- Each published PDF carries a digital seal, so any later edit shows as a broken signature in PDF readers.
- The audit log is append-only and hash-chained. A nightly job checks the log and the stored files, and raises an alert if anything changed.
- Documents are only deleted through a two-administrator process with a 30-day grace period. Signature records and the audit log are always kept.

## Features

- Login and signing with Z + PIN + Teams code (two-factor authentication)
- Signature placement with tags in the document (`{{firma:gerente_calidad}}`) or by hand on the page preview
- Single or batch signing (up to 20 documents with one PIN and one code)
- A new sealed PDF version for every signature, with a SHA-256 hash chain
- Public verification page (`/v/{id}`) with a local file check
- Integration API (`/api/v1`) with per-app API keys, idempotency and HMAC-signed webhooks
- Admin console: users (CSV/XLSX import), signature roles and substitutes, catalogs, apps, two-admin deletion, audit log, dashboard
- OTTO help assistant (FAQ and guided tour)

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite, Tailwind CSS 4, React Router, TanStack Query, pdf.js |
| Backend | Node.js 24, Express 5, Mongoose, agenda (job queue) |
| PDF | pdf-lib, pdfjs-dist, @signpdf (PAdES seal), qrcode, sharp; LibreOffice for DOCX → PDF |
| Database | MongoDB 8 (replica set) |
| Notifications | Power Automate / Teams Workflows, SMTP fallback |
| Runtime | PM2 on Ubuntu |

## Getting started

### Prerequisites

- Node.js 24
- MongoDB 8 on `localhost:27017`
- LibreOffice (only for DOCX uploads; set `SOFFICE_PATH`)

### Installation

```bash
npm run install:all           # backend + frontend dependencies
npm run setup:dev             # creates backend/.env with secrets and a self-signed seal certificate
npm run migrate               # indexes, settings and the protected "Administrador Control" account
npm run seed -- --with-pins   # sample data; every sample user gets PIN 246810
```

### Run

```bash
npm run dev:api      # API     → http://localhost:3060
npm run dev:worker   # worker (conversion, stamping, sealing, webhooks, schedules)
npm run dev:web      # web app → http://localhost:5160
```

In development, one-time codes are printed in the API terminal (`[DEV OTP] Z100200 (login): 123456`).
Sample users: `Z100100` (admin), `Z100200`, `Z100345`, `Z100500`, `Z100777`.

## Configuration

All settings are environment variables in `backend/.env`. [`backend/.env.example`](backend/.env.example) lists and explains each one. The main ones:

| Variable | Purpose |
| --- | --- |
| `PORT` | API port (3060) |
| `MONGO_URI` | MongoDB connection |
| `PUBLIC_BASE_URL` | Base URL printed in every QR code |
| `SEAL_P12_PATH`, `SEAL_P12_PASSPHRASE` | Seal certificate |
| `PA_OTP_FLOW_URL`, `PA_NOTIFY_FLOW_URL`, `PA_FLOW_SECRET` | Teams flows |
| `SYSTEM_ADMIN_*` | Protected administrator account |

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev:api` / `dev:worker` / `dev:web` | Development servers |
| `npm run build` | Production build of the frontend |
| `npm test` | Backend unit tests |
| `npm run lint` | Frontend lint |
| `npm run migrate` | Database migrations |
| `npm run seed` | Sample data (development only) |

## Testing

```bash
npm test                                   # unit tests
cd backend && npm run test:e2e -- api.log  # end-to-end smoke test (development database only)
```

The smoke test needs the API and the worker running, with the API output saved to `api.log` (`node src/api.js > api.log 2>&1`).

## Deployment

Production runs on Ubuntu under PM2 (`ecosystem.config.cjs`: 2 API instances + 1 worker). The API serves the built frontend and the verification page, so no reverse proxy is needed. Step-by-step guide: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

## Project structure

```
backend/     API (src/api.js), worker (src/worker.js), scripts, tests
frontend/    React web app
docs/        OpenAPI reference and deployment guide
deploy/      Backup script
```

## Documentation

- [`E-Signature_Portal_Spec.md`](E-Signature_Portal_Spec.md): technical specification
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md): installation and operation
- [`docs/openapi.yaml`](docs/openapi.yaml): Integration API, also served at `GET /api/v1/docs`
- [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md): ZF visual design system

## Maintainers

ZF Smart Factory, El Salto.
