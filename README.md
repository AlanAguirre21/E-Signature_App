# E-Signature Portal — ZF El Salto

Replaces hand-signed paper approvals. A PDF or DOCX is submitted from the portal or by another plant app through an API; the portal resolves who signs from its own roles; each signer authenticates with **Z + PIN + a Teams one-time code**; the system stamps a **QR code + saved signature image** where the document marks it, seals every new version with a PAdES signature, and records an append-only, hash-chained audit trail. Scanning any QR opens a public verification page on the plant network.

Full requirements: *E-Signature Portal — Technical Specification* (`E-Signature_Portal_Spec.md`, kept outside the repository). Visual style: [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md).

## Repository

```
backend/    Node 24 + Express 5 — esign-api (src/api.js) and esign-worker (src/worker.js)
  src/modules/   auth, me, documents, signing, verify, integration (/api/v1), webhooks, admin
  src/pdf/       validate, convert (LibreOffice), anchors (pdf.js), stamp (pdf-lib + QR), seal (@signpdf)
  src/jobs/      agenda queue + scheduled jobs (reminders, expiry, integrity, purge)
  scripts/       setup-dev, seed, migrate, bootstrap-admin
  test/          unit (vitest) and e2e smoke test
frontend/   React 19 + Vite + Tailwind 4 (ZF design system), React Router, TanStack Query, pdf.js viewer
docs/       openapi.yaml (served at /api/v1/docs), DEPLOYMENT.md
deploy/     backup.sh
ecosystem.config.cjs   PM2 (2 × api cluster, 1 × worker)
```

## Development

Requirements: Node 24, MongoDB 8 on `localhost:27017`. LibreOffice is only needed for DOCX uploads (`SOFFICE_PATH`).

```bash
npm run install:all              # backend + frontend dependencies
npm run setup:dev                # backend/.env with random secrets + self-signed seal certificate
npm run migrate
npm run seed -- --with-pins      # sample areas, positions, roles, types and users (PIN 246810)

npm run dev:api                  # terminal 1 — http://localhost:3060
npm run dev:worker               # terminal 2 — conversions, stamping, sealing, webhooks
npm run dev:web                  # terminal 3 — http://localhost:5160 (proxies /api and /v to :3060)
```

Without Power Automate configured, **one-time codes are printed in the API terminal** (`[DEV OTP] Z100200 (login): 123456`). Seeded users: `Z100100` / `Z100101` (admins), `Z100200` Supervisor de Producción, `Z100345` Gerente de Calidad, `Z100500` Director de Planta, `Z100777` Ingeniero de Calidad.

Signature tags in documents: `{{firma:gerente_calidad}}`, `{{firma:supervisor#2}}`, `{{firma:@manager;w=200;h=70}}`. Documents without tags get boxes placed by hand on the page preview.

## Tests

```bash
npm test                         # backend unit tests (PDF pipeline, PIN/OTP rules, crypto, audit chain, HMAC)
npm run lint                     # frontend (oxlint)
```

End-to-end smoke test (development database only — it creates documents, an API app and a deletion):

```bash
cd backend
node src/api.js > api.log 2>&1   # API output must go to a file: the test reads the dev codes from it
node src/worker.js               # other terminal
npm run test:e2e -- api.log
```

It covers login, signature images, upload → anchors → slots, single and batch signing, version chain, verification page, the Integration API with idempotency and HMAC webhooks, the integrity job (tampered file → alert → resolve) and the two-admin deletion flow through purge.

## Production

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md): Ubuntu + PM2, MongoDB replica set with auth, TLS, seal certificate, Power Automate flows, backups, release procedure. The API serves the built frontend (`frontend/dist`) and the verification page itself; no reverse proxy is required.

## Integration API

Calling apps authenticate with an API key issued in **Admin → Apps e integración**. Reference: `GET /api/v1/docs` ([`docs/openapi.yaml`](docs/openapi.yaml)).
